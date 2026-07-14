"""
easun_smha.simulator
~~~~~~~~~~~~~~~~~~~~

Synthetic telemetry generator for the EASUN SMHA-4KW-U.

Emulates a full day of solar production and battery cycling using a
simplified clear-sky irradiance profile, then POSTs normalised telemetry
to the configured Sunny Side Up ingest endpoint.

This is the **critical testing piece** — it lets the rest of the system
(backend, frontend, dashboard) run and be exercised without any hardware.

CLI::

    # Dev: POST to local backend every 2 seconds
    python -m easun_smha.simulator --simulate --rate=2s

    # Override URL
    python -m easun_smha.simulator --simulate --url=http://localhost:3000/api/telemetry

The ``--simulate`` flag enables a built-in irradiance curve; omit it to run
in "live" mode where the simulator pulls from a real attached inverter
(if you also run poller.py in parallel as a co-process).

Rate format: ``<integer><unit>`` where unit is ``s`` (seconds) or ``ms``
(milliseconds).  Examples: ``2s``, ``500ms``.
"""

from __future__ import annotations

import argparse
import asyncio
import datetime
import json
import logging
import math
import os
import random
import signal
import sys
import time
from typing import Optional

import httpx

from .registers import REGISTER_MAP

log = logging.getLogger("easun_smha.simulator")

# ---------------------------------------------------------------------------
# Irradiance profile
# ---------------------------------------------------------------------------

def _irradiance_fraction(hour: float) -> float:
    """
    Clear-sky normalised irradiance over a 24-hour period.

    Returns a value 0..1 approximating a Gaussian sun arc centred at noon.
    Overnight (hour < 6 or hour >= 18) the value is 0.
    """
    if hour < 6.0 or hour >= 18.0:
        return 0.0
    # Gaussian centred at noon with sigma ≈ 3.5 h
    sigma = 3.5
    mu = 12.0
    return math.exp(-0.5 * ((hour - mu) / sigma) ** 2)


# ---------------------------------------------------------------------------
# Synthetic inverter model
# ---------------------------------------------------------------------------

class SyntheticInverter:
    """
    Generates realistic EASUN SMHA telemetry from a solar irradiance input.

    Parameters
    ----------
    rated_w : float
        Rated inverter output in watts (default 4000 for SMHA-4KW-U).
    battery_wh : float
        Usable battery capacity in Wh (default 5120 = 24 V 200 Ah LiFePO4).
    max_pv_w : float
        Peak PV array nameplate watts (default 2090 W per target array spec).
    """

    def __init__(
        self,
        rated_w: float = 4000.0,
        battery_wh: float = 5120.0,
        max_pv_w: float = 2090.0,
        seed: Optional[int] = None,
    ) -> None:
        self.rated_w = rated_w
        self.battery_wh = battery_wh
        self.max_pv_w = max_pv_w

        # Internal state
        self._battery_soc = 75.0   # start at 75%
        self._rng = random.Random(seed)

        # Simulation parameters (realistic for a 4 kW hybrid)
        self.panel_temp_c = 25.0    # will vary with irradiance

    def step(self, irradiance: float, dt_hours: float) -> dict:
        """
        Advance the simulation by ``dt_hours`` given normalised irradiance (0..1).

        Returns a normalised telemetry dict.
        """
        import datetime as dt
        import math

        # ── Solar ────────────────────────────────────────────────────────────
        solar_w = round(self.max_pv_w * irradiance + self._rng.gauss(0, 5), 1)
        solar_w = max(0.0, solar_w)
        # Voltage varies 200–320 V over the day (series string)
        solar_v = round(200 + 120 * irradiance + self._rng.gauss(0, 1.5), 1)
        solar_a = round(solar_w / max(solar_v, 1), 2) if solar_v > 0 else 0.0

        # ── Battery ─────────────────────────────────────────────────────────
        # Net battery energy in Wh this step
        # PV production minus load demand (≈35% of rated, constant for demo)
        load_w = round(self.rated_w * (0.30 + 0.05 * math.sin(2 * math.pi * time.time() / 3600)), 0)
        net_wh = (solar_w - load_w) * dt_hours

        # Positive net → battery charging; negative → discharging
        self._battery_soc += (net_wh / self.battery_wh) * 100.0
        self._battery_soc = round(max(5.0, min(100.0, self._battery_soc)), 1)

        # Battery voltage (24 V nominal, varies with SOC)
        battery_v = round(24.0 + 4.0 * (self._battery_soc / 100.0) + self._rng.gauss(0, 0.1), 1)
        # Battery current (derived)
        if battery_v > 0:
            battery_a = round(net_wh / max(dt_hours * battery_v, 0.1), 2)
        else:
            battery_a = 0.0
        battery_w = round(battery_v * battery_a, 1)

        # ── Inverter / Grid ─────────────────────────────────────────────────
        # Inverter output follows load, capped at rated power
        inverter_w = round(min(load_w, self.rated_w * 0.95) + self._rng.gauss(0, 3), 0)
        inverter_w = max(0.0, inverter_w)

        # Grid: surplus → export, deficit → import; balance check
        grid_w = round(solar_w - battery_w - inverter_w, 1)

        # ── Frequency / temperature ─────────────────────────────────────────
        frequency_hz = round(60.0 + self._rng.gauss(0, 0.05), 2)
        self.panel_temp_c = round(25.0 + 20.0 * irradiance + self._rng.gauss(0, 0.5), 1)

        return {
            "ts":           dt.datetime.now(dt.timezone.utc).isoformat(),
            "inverter_id":  1,
            "solar_v":      solar_v,
            "solar_a":      solar_a,
            "solar_w":      solar_w,
            "battery_v":    round(battery_v, 1),
            "battery_a":    round(battery_a, 2),
            "battery_w":    battery_w,
            "battery_soc":  self._battery_soc,
            "inverter_w":   inverter_w,
            "load_w":       load_w,
            "grid_w":       grid_w,
            "frequency_hz": frequency_hz,
            "panel_temp_c": self.panel_temp_c,
            "weather":      "sunny",
            "source":       "easun_smha",
        }


# ---------------------------------------------------------------------------
# Irradiance → weather label
# ---------------------------------------------------------------------------

def _weather_label(irradiance: float) -> str:
    if irradiance > 0.75:
        return "sunny"
    elif irradiance > 0.40:
        return "partly_cloudy"
    elif irradiance > 0.10:
        return "cloudy"
    else:
        return "night"


# ---------------------------------------------------------------------------
# Rate parser
# ---------------------------------------------------------------------------

def _parse_rate(rate_str: str) -> float:
    """
    Parse a rate string like '2s' or '500ms' into a float number of seconds.
    """
    rate_str = rate_str.strip().lower()
    if rate_str.endswith("ms"):
        return float(rate_str[:-2]) / 1000.0
    if rate_str.endswith("s"):
        return float(rate_str[:-1])
    raise ValueError(f"Invalid rate format: {rate_str!r} — use e.g. '2s' or '500ms'")


# ---------------------------------------------------------------------------
# Main simulator loop
# ---------------------------------------------------------------------------

async def _simulate(
    url: str,
    rate_s: float,
    token: str,
    loop_forever: bool = True,
    max_iterations: Optional[int] = None,
) -> int:
    """
    Run the synthetic irradiance loop.

    Returns the number of telemetry rows generated.
    """
    inverter = SyntheticInverter(seed=None)  # random each run
    count = 0
    last_time = time.monotonic()

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        while True:
            now = time.monotonic()
            elapsed_hours = (now - last_time) / 3600.0
            last_time = now

            # Current hour for irradiance curve
            t = datetime.datetime.now(datetime.timezone.utc)
            hour = t.hour + t.minute / 60.0 + t.second / 3600.0
            irradiance = _irradiance_fraction(hour)

            telemetry = inverter.step(irradiance, max(elapsed_hours, 0.001))
            telemetry["weather"] = _weather_label(irradiance)

            log.debug("Generated: solar_w=%.1f  battery_soc=%.1f  irradiance=%.2f",
                      telemetry["solar_w"], telemetry["battery_soc"], irradiance)

            if token:
                try:
                    resp = await client.post(url, json=telemetry, headers=headers)
                    resp.raise_for_status()
                    log.info("POST → %s  [%d/%s] solar_w=%.0f battery_soc=%.0f%%",
                             url, resp.status_code, resp.elapsed.total_seconds(),
                             telemetry["solar_w"], telemetry["battery_soc"])
                except httpx.HTTPError as exc:
                    log.error("POST failed: %s", exc)
            else:
                # No auth — print to stdout so test can capture it
                print(json.dumps(telemetry), flush=True)

            count += 1
            if not loop_forever or (max_iterations is not None and count >= max_iterations):
                break

            await asyncio.sleep(rate_s)

    return count


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

INGEST_TOKEN = os.environ.get("INGEST_TOKEN", "")

def main() -> None:
    parser = argparse.ArgumentParser(
        description="EASUN SMHA-4KW-U synthetic telemetry simulator",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--simulate", action="store_true",
        help="Run in synthetic irradiance mode (required for testing without hardware)",
    )
    parser.add_argument(
        "--rate", default="2s",
        help="Emit interval, e.g. '2s' or '500ms' (default: 2s)",
    )
    parser.add_argument(
        "--url",
        default=os.environ.get(
            "TELEMETRY_URL", "http://localhost:3000/api/telemetry"
        ),
        help="Ingest endpoint URL (default: TELEMETRY_URL env or http://localhost:3000/api/telemetry)",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("INGEST_TOKEN", ""),
        help="Bearer token for auth (default: INGEST_TOKEN env)",
    )
    parser.add_argument(
        "--iterations", type=int, default=None,
        help="Number of iterations to run then exit (default: run forever)",
    )
    parser.add_argument(
        "--verbose", "-v", action="store_true",
        help="Enable DEBUG logging",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )

    if not args.simulate:
        log.error("--simulate is required (silences accidental hardware-polling in test).")
        sys.exit(1)

    rate_s = _parse_rate(args.rate)
    log.info("Starting EASUN SMHA simulator — rate=%s  url=%s", args.rate, args.url)

    loop_forever = args.iterations is None
    try:
        count = asyncio.run(_simulate(
            url=args.url,
            rate_s=rate_s,
            token=args.token,
            loop_forever=loop_forever,
            max_iterations=args.iterations,
        ))
        log.info("Simulator completed — %d rows generated.", count)
    except KeyboardInterrupt:
        log.info("Interrupted — exiting.")


if __name__ == "__main__":
    main()
