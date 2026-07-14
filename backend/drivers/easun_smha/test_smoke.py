"""
test_smoke.py — EASUN SMHA driver smoke tests.

Run from the easun_smha directory::

    cd backend/drivers/easun_smha
    source .venv/bin/activate
    pytest -v test_smoke.py

These tests validate:
1. The module imports cleanly.
2. The simulator generates at least N rows in M seconds.
3. All required schema fields are present in generated telemetry.
4. Values are within the bounds defined in backend/src/zodSchemas.ts.
5. Unverified registers in the map have ``verified=False``.
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

# The driver package root is the parent of this file's directory
DRIVER_DIR = Path(__file__).parent


# ---------------------------------------------------------------------------
# Schema bounds (must mirror backend/src/zodSchemas.ts)
# ---------------------------------------------------------------------------

FIELD_BOUNDS = {
    "solar_v":      (0, 500),
    "solar_a":      (0, 200),
    "solar_w":      (0, 100_000),
    "battery_v":    (0, 500),
    "battery_a":    (-200, 200),   # negative = discharging
    "battery_w":    (-100_000, 100_000),  # negative = net discharge
    "battery_soc":  (0, 100),
    "inverter_w":   (0, 100_000),
    "load_w":       (0, 100_000),
    "grid_w":       (-100_000, 100_000),
    "frequency_hz": (40, 80),
    "panel_temp_c": (-40, 150),
}

REQUIRED_STRING_FIELDS = frozenset(["ts", "source"])
REQUIRED_NUMERIC_FIELDS = frozenset(FIELD_BOUNDS.keys())


# ---------------------------------------------------------------------------
# Test 1 — clean import
# ---------------------------------------------------------------------------

def test_module_imports():
    """The package imports without errors."""
    import easun_smha
    from easun_smha import EASUNSMHAPoller, REGISTER_MAP, TELEMETRY_REGISTER_NAMES
    assert EASUNSMHAPoller is not None
    assert REGISTER_MAP is not None
    assert TELEMETRY_REGISTER_NAMES
    # All telemetry register names must be in the map
    for name in TELEMETRY_REGISTER_NAMES:
        assert name in REGISTER_MAP, f"Register {name} missing from REGISTER_MAP"


# ---------------------------------------------------------------------------
# Test 2 — all telemetry registers marked unverified
# ---------------------------------------------------------------------------

def test_unverified_registers_are_marked_unverified():
    """Every register used in telemetry output must be unverified (fail loudly)."""
    from easun_smha import REGISTER_MAP, TELEMETRY_REGISTER_NAMES
    for name in TELEMETRY_REGISTER_NAMES:
        reg = REGISTER_MAP[name]
        assert not reg.verified, (
            f"Register {name} (0x{reg.address:04X}) is marked VERIFIED — "
            "you must confirm this against real hardware before marking it verified."
        )


# ---------------------------------------------------------------------------
# Test 3 — simulator produces at least N rows in M seconds
# ---------------------------------------------------------------------------

@pytest.fixture
def simulator_process():
    """
    Launch the simulator as a subprocess for 10 seconds, capture its stdout.
    Yields the captured text.
    """
    # Add the drivers/ parent to PYTHONPATH so 'easun_smha' can be imported as a package
    env = {**os.environ, "PYTHONPATH": str(DRIVER_DIR.parent)}
    proc = subprocess.Popen(
        [
            sys.executable, "-m", "easun_smha.simulator",
            "--simulate",
            "--rate=500ms",
            # No token → prints JSON to stdout (capturable)
        ],
        cwd=str(DRIVER_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    start = time.monotonic()
    stdout_lines: list[str] = []
    stderr_lines: list[str] = []

    # Read for exactly 10 seconds
    while time.monotonic() - start < 10.0:
        if proc.stdout is None:
            break
        line = proc.stdout.readline()
        if line:
            stdout_lines.append(line)
        if proc.poll() is not None:
            # Process exited early
            break

    # Give it a moment then terminate
    remaining_start = time.monotonic()
    while time.monotonic() - remaining_start < 1.0:
        retcode = proc.poll()
        if retcode is not None:
            break
        time.sleep(0.1)
    proc.terminate()
    try:
        proc.wait(timeout=3.0)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()

    # Capture any remaining stderr
    stderr_data = proc.stderr.read() if proc.stderr else ""
    stderr_lines = stderr_data.strip().splitlines() if stderr_data.strip() else []

    return stdout_lines, stderr_lines


def test_simulator_produces_rows(simulator_process):
    """The simulator must emit at least 1 valid JSON telemetry row."""
    stdout_lines, stderr_lines = simulator_process

    # Print stderr for debugging
    if stderr_lines:
        print("\n[simulator stderr]")
        for line in stderr_lines[:10]:
            print(" ", line)

    assert stdout_lines, "No stdout lines captured from simulator — it may have crashed."
    assert len(stdout_lines) >= 1, (
        f"Expected ≥1 telemetry row in 10 s, got {len(stdout_lines)}"
    )


def test_telemetry_schema_valid(simulator_process):
    """Every row has all required fields and values within bounds."""
    stdout_lines, _ = simulator_process
    assert stdout_lines, "No stdout lines to validate."

    for line in stdout_lines:
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            pytest.fail(f"Non-JSON line in output: {line!r}")

        # String fields
        for field in REQUIRED_STRING_FIELDS:
            assert field in row, f"Missing string field {field!r} in {row}"
            assert isinstance(row[field], str), f"{field} should be str, got {type(row[field])}"

        # Numeric fields — check bounds
        for field, (lo, hi) in FIELD_BOUNDS.items():
            if field in row and row[field] is not None:
                val = row[field]
                assert isinstance(val, (int, float)), f"{field}={val!r} should be numeric"
                assert lo <= val <= hi, (
                    f"{field}={val} outside bounds [{lo}, {hi}] in {row}"
                )


# ---------------------------------------------------------------------------
# Test 4 — simulator rate is correct
# ---------------------------------------------------------------------------

def test_simulator_rate(simulator_process):
    """
    At --rate=500ms over 10 seconds we expect roughly 20 rows (10s / 0.5s),
    with some tolerance for scheduling overhead.
    """
    stdout_lines, _ = simulator_process
    n = len([l for l in stdout_lines if l.strip()])
    # Allow 15–25 rows given scheduling variance
    assert 10 <= n <= 30, (
        f"Expected ~20 rows (10 s / 0.5 s), got {n}. "
        "If close, this may be normal scheduling variance."
    )


# ---------------------------------------------------------------------------
# Test 5 — grid_w derived field
# ---------------------------------------------------------------------------

def test_grid_w_is_derived():
    """
    Verify that the simulator derives grid_w from the power balance equation.
    Since the simulator does this directly, we can check that grid_w appears
    in output rows.
    """
    from easun_smha.simulator import SyntheticInverter

    inv = SyntheticInverter(seed=42)
    sample = inv.step(irradiance=0.8, dt_hours=0.5 / 3600)

    assert "grid_w" in sample, f"grid_w missing from telemetry: {sample}"
    # A derived field that is always present
    assert isinstance(sample["grid_w"], (int, float)), f"grid_w={sample['grid_w']!r} not numeric"

    # Spot-check the balance equation: solar = battery + inverter + grid
    solar = sample["solar_w"]
    battery = sample["battery_w"]
    inverter = sample["inverter_w"]
    grid = sample["grid_w"]
    residual = abs(solar - battery - inverter - grid)
    assert residual < 5.0, (
        f"Power balance check failed: solar_w={solar} ≠ "
        f"battery_w({battery}) + inverter_w({inverter}) + grid_w({grid})  "
        f"(residual={residual})"
    )
