"""
easun_smha.poller
~~~~~~~~~~~~~~~~~

Async Modbus TCP poller for the EASUN SMHA-4KW-U hybrid inverter.

Connects to a Modbus TCP<->RS485 bridge (typically an ESP32 running
ModbusMaster in TCP-server mode, or a USB-to-RS485 adapter on a local host)
and continuously reads the register map defined in ``registers.py``.

Each poll cycle produces a normalised telemetry dict that is passed to a
user-supplied ``on_telemetry(telemetry: dict)`` callback.

Usage::

    async def main():
        poller = EASUNSMHAPoller(
            host="192.168.1.100",
            port=502,
            unit=1,
            interval_s=2.0,
        )
        poller.on_telemetry = lambda t: print(t)
        await poller.start()
        await asyncio.sleep(60)
        await poller.stop()

CLI::

    python -m easun_smha.poller --host=192.168.1.100 --port=502 --unit=1 --interval=2
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
import time
from datetime import datetime, timezone
from typing import Callable, Optional

from pymodbus.client import AsyncModbusTcpClient
from pymodbus.exceptions import ModbusException

from .registers import (
    REGISTER_MAP,
    TELEMETRY_REGISTER_NAMES,
    Register,
    RegisterType,
)

log = logging.getLogger("easun_smha.poller")


def _setup_logging(level: int = logging.INFO) -> None:
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S",
    )


# ---------------------------------------------------------------------------
# Normalised telemetry schema (matches backend/src/zodSchemas.ts TelemetryInput)
# ---------------------------------------------------------------------------

SCHEMA_FIELDS = {
    "solar_v", "solar_a", "solar_w",
    "battery_v", "battery_a", "battery_w", "battery_soc",
    "inverter_w", "load_w", "grid_w",
    "frequency_hz", "panel_temp_c",
}


def _make_empty_telemetry() -> dict:
    return {
        "ts":          datetime.now(timezone.utc).isoformat(),
        "inverter_id": 1,
        "source":      "easun_smha",
        "weather":     None,
        **{f: None for f in SCHEMA_FIELDS},
    }


# ---------------------------------------------------------------------------
# Value decoding helpers
# ---------------------------------------------------------------------------

def _decode_register(register: Register, high: int, low: int) -> Optional[float]:
    """
    Decode a raw (high, low) uint16 pair into a Python value per ``register.type``.
    Returns None if the register is unverified.
    """
    if not register.verified:
        log.warning(
            "Register %s (0x%04X) is UNVERIFIED — returning None instead of fabricated value",
            register.name, register.address,
        )
        return None

    match register.type:
        case RegisterType.UINT16:
            raw = low
            return raw / register.scale if register.scale != 1.0 else float(raw)

        case RegisterType.INT16:
            raw = low
            # Sign-extend 16-bit signed int
            if raw >= 0x8000:
                raw -= 0x10000
            return raw / register.scale if register.scale != 1.0 else float(raw)

        case RegisterType.UINT32 | RegisterType.INT32:
            combined = (high << 16) | low
            if register.type == RegisterType.INT32 and combined >= 0x80000000:
                combined -= 0x100000000
            return combined / register.scale if register.scale != 1.0 else float(combined)

        case RegisterType.FLOAT:
            import struct
            # IEEE-754 big-endian: high is MSW, low is LSW
            packed = struct.pack(">HH", high, low)
            return struct.unpack(">f", packed)[0]

        case RegisterType.STRING:
            # Each uint16 is two ASCII chars (high-byte first)
            chars = []
            for word in (high, low):
                hi = (word >> 8) & 0xFF
                lo = word & 0xFF
                if hi >= 0x20:
                    chars.append(chr(hi))
                if lo >= 0x20:
                    chars.append(chr(lo))
            return "".join(chars).rstrip("\x00")

        case _:
            log.warning("Unknown register type %s for %s", register.type, register.name)
            return None


# ---------------------------------------------------------------------------
# Poller class
# ---------------------------------------------------------------------------

class EASUNSMHAPoller:
    """
    Async Modbus TCP poller for the EASUN SMHA-4KW-U.

    Parameters
    ----------
    host : str
        Modbus TCP bridge hostname or IP.
    port : int
        Modbus TCP port (default 502).
    unit : int
        Modbus unit / slave ID (default 1).
    interval_s : float
        Poll interval in seconds (default 2.0).
    """

    def __init__(
        self,
        host: str,
        port: int = 502,
        unit: int = 1,
        interval_s: float = 2.0,
    ) -> None:
        self.host = host
        self.port = port
        self.unit = unit
        self.interval_s = interval_s

        # User callback: def on_telemetry(telemetry: dict) -> None
        self.on_telemetry: Optional[Callable[[dict], None]] = None

        self._client: Optional[AsyncModbusTcpClient] = None
        self._running = False
        self._task: Optional[asyncio.Task] = None
        self._last_grid_w: Optional[float] = None  # for grid_w derivation

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    async def start(self) -> None:
        """Begin polling. Idempotent."""
        if self._running:
            log.warning("Poller is already running.")
            return
        log.info("Starting EASUN SMHA poller — host=%s port=%d unit=%d interval=%.1fs",
                 self.host, self.port, self.unit, self.interval_s)
        self._running = True
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        """Stop polling gracefully."""
        log.info("Stopping EASUN SMHA poller.")
        self._running = False
        if self._task:
            try:
                await asyncio.wait_for(self._task, timeout=5.0)
            except asyncio.TimeoutError:
                log.warning("Poller task did not exit cleanly; cancelling.")
                self._task.cancel()
        if self._client and self._client.protocol:
            self._client.close()
            await asyncio.sleep(0.1)
        log.info("Poller stopped.")

    # ------------------------------------------------------------------
    # Internal loop
    # ------------------------------------------------------------------

    async def _loop(self) -> None:
        while self._running:
            try:
                await self._poll_cycle()
            except ModbusException as exc:
                log.error("Modbus error during poll cycle: %s", exc)
                # Reconnect on Modbus error
                await self._reconnect()
            except OSError as exc:
                log.error("Network error during poll cycle: %s — will retry.", exc)
                await self._reconnect()
            except Exception as exc:
                log.exception("Unexpected error in poll cycle: %s", exc)

            await asyncio.sleep(self.interval_s)

    async def _reconnect(self) -> None:
        """Close existing connection and wait before reconnecting."""
        if self._client:
            try:
                self._client.close()
            except Exception:
                pass
        await asyncio.sleep(3.0)
        self._client = None

    async def _ensure_connected(self) -> AsyncModbusTcpClient:
        """Lazily create and return a Modbus TCP client."""
        if self._client is None or not self._client.connected:
            self._client = AsyncModbusTcpClient(
                self.host,
                port=self.port,
                timeout=5.0,
            )
            # pymodbus async client connects on first read; give it a moment
            await asyncio.sleep(0.5)
            if not self._client.connected:
                raise OSError(f"Failed to connect to {self.host}:{self.port}")
        return self._client

    async def _poll_cycle(self) -> None:
        """Read all telemetry registers and dispatch the normalised dict."""
        client = await self._ensure_connected()

        telemetry = _make_empty_telemetry()
        telemetry["ts"] = datetime.now(timezone.utc).isoformat()

        # Collect values from all telemetry registers
        raw: dict[str, tuple[int, int]] = {}  # name -> (high, low)

        for name in sorted(TELEMETRY_REGISTER_NAMES):
            reg = REGISTER_MAP[name]

            if reg.word_count == 1:
                result = await client.read_holding_registers(
                    reg.address, 1, slave=self.unit
                )
                if result.isError():
                    log.warning("Modbus read error for %s (0x%04X): %s",
                                name, reg.address, result)
                    continue
                value = _decode_register(reg, 0, result.registers[0])
            else:
                # Multi-register read (uint32, float32, string)
                result = await client.read_holding_registers(
                    reg.address, reg.word_count, slave=self.unit
                )
                if result.isError():
                    log.warning("Modbus read error for %s (0x%04X+%d): %s",
                                name, reg.address, reg.word_count, result)
                    continue
                if len(result.registers) < reg.word_count:
                    log.warning("Short read for %s — got %d words, expected %d",
                                name, len(result.registers), reg.word_count)
                    continue
                high = result.registers[0]
                low  = result.registers[1]
                value = _decode_register(reg, high, low)

            if value is None:
                continue  # unverified

            telemetry[name] = round(value, 3)

        # Derive grid_w from power balance equation:
        #   solar_w = battery_w + inverter_w + grid_w
        #   → grid_w = solar_w - battery_w - inverter_w
        solar_w = telemetry.get("solar_w")
        battery_w = telemetry.get("battery_w")
        inverter_w = telemetry.get("inverter_w")
        if all(v is not None for v in [solar_w, battery_w, inverter_w]):
            telemetry["grid_w"] = round(solar_w - battery_w - inverter_w, 1)

        # Filter out None values for cleanliness
        telemetry = {k: v for k, v in telemetry.items() if v is not None}

        log.debug("Poll result: %s", json.dumps(telemetry, default=str))

        if self.on_telemetry:
            self.on_telemetry(telemetry)
        else:
            log.info("No on_telemetry callback — dropping result: %s",
                     json.dumps(telemetry, default=str))

        self._last_grid_w = telemetry.get("grid_w")


# ---------------------------------------------------------------------------
# CLI entry point
# ---------------------------------------------------------------------------

INGEST_TOKEN = os.environ.get("INGEST_TOKEN", "")


async def _cli_main(args: argparse.Namespace) -> None:
    import httpx

    url = f"http://{args.host}:{args.port}/api/telemetry"
    log.info("EASUN SMHA poller — telemetry will be POSTed to %s", url)

    poller = EASUNSMHAPoller(
        host=args.target_host or args.host,
        port=args.target_port or args.port,
        unit=args.unit,
        interval_s=args.interval,
    )

    async def post_telemetry(telemetry: dict) -> None:
        if not INGEST_TOKEN:
            log.warning("INGEST_TOKEN env var not set — skipping POST")
            return
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(
                    url,
                    json=telemetry,
                    headers={
                        "Authorization": f"Bearer {INGEST_TOKEN}",
                        "Content-Type": "application/json",
                    },
                )
                resp.raise_for_status()
                log.debug("POST %s → %d", url, resp.status_code)
        except httpx.HTTPError as exc:
            log.error("Failed to POST telemetry: %s", exc)

    poller.on_telemetry = post_telemetry  # type: ignore[assignment]

    try:
        await poller.start()
        while True:
            await asyncio.sleep(10)
    except asyncio.CancelledError:
        pass
    finally:
        await poller.stop()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="EASUN SMHA-4KW-U Modbus TCP poller",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--host", default=os.environ.get("SMHA_HOST", "192.168.1.100"),
        help="Modbus TCP bridge host (default: SMHA_HOST env or 192.168.1.100)",
    )
    parser.add_argument(
        "--port", type=int, default=int(os.environ.get("SMHA_PORT", "502")),
        help="Modbus TCP port (default: SMHA_PORT env or 502)",
    )
    parser.add_argument(
        "--unit", type=int, default=1,
        help="Modbus unit/slave ID (default: 1)",
    )
    parser.add_argument(
        "--interval", type=float, default=2.0,
        help="Poll interval in seconds (default: 2.0)",
    )
    parser.add_argument(
        "--target-host", default=None,
        help="Telemetry POST target host (default: same as --host)",
    )
    parser.add_argument(
        "--target-port", type=int, default=3000,
        help="Telemetry POST target port (default: 3000)",
    )
    parser.add_argument(
        "--verbose", "-v", action="store_true",
        help="Enable DEBUG logging",
    )
    args = parser.parse_args()

    _setup_logging(logging.DEBUG if args.verbose else logging.INFO)

    try:
        asyncio.run(_cli_main(args))
    except KeyboardInterrupt:
        log.info("Interrupted — exiting.")


if __name__ == "__main__":
    main()
