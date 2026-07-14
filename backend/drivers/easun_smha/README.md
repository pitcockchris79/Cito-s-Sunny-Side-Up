# EASUN SMHA-4KW-U Driver

Pure-Python 3 async Modbus driver for the **EASUN SMHA-4KW-U** 24 V / 4 kW hybrid inverter.

> ⚠️ **Unverified registers:** The register map below is based on common
> EASUN/SRNE hybrid-inverter layouts. Most registers are **UNVERIFIED** —
> the poller will log a warning and return `None` for any unverified register
> rather than fabricating a value. If you have a real unit, please verify and
> submit corrections.

---

## Wiring

The SMHA-4KW-U has a **USB-B "Comm" port** that exposes RS485.

| USB-B Pin | Signal    | RS485 Polarity | Notes                         |
|-----------|-----------|---------------|-------------------------------|
| 1         | RS485-A   | + (non-inv)   | Connect to MAX485 A / D+      |
| 2         | RS485-B   | - (inverting) | Connect to MAX485 B / D-      |
| 3         | GND       | Common ref    | Optional shield drain         |
| 4         | NC        | —             | Not connected                 |
| USB shell | chassis   | Shield drain  | Tie to PE earth at one end    |

**Full chain:** SMHA USB-B → USB-A cable → Linux server (or ESP32 bridge) → MAX485 TTL adapter → RS485 bus.

Typical Modbus settings: 9600 baud, 8 data bits, 1 stop bit, no parity.

### RS485 USB Adapter on Linux

```bash
# Find the device
ls /dev/ttyUSB*   # FTDI / CH340 adapter
# or
ls /dev/ttyACM*   # CDC-ACM adapter

# Test with stty (optional)
stty -F /dev/ttyUSB0 9600 raw -echo
```

### ESP32 RS485 Bridge (Option B)

If the inverter is remote, an ESP32-S3 with a MAX485 can act as a Modbus TCP<->RTU bridge (see `HARDWARE_INTEGRATION_GUIDE.md` §3).

```
SMHA Comm Port ──RS485──┬── MAX485 TTL ──UART── ESP32 ──WiFi── Router ── PC
         (up to 100 m)  └─────── (short TTL run) ──────────────────────────
```

---

## Register Map

All registers are **Modbus holding registers** (function code `0x03`), unit ID `1`.

> 🔴 = **UNVERIFIED** — derived from common EASUN/SRNE hybrid layouts.
> Poller will `log.warning()` and return `None`.

| Address | Name             | Type   | Unit | Scale  | Description                              | Status |
|---------|------------------|--------|------|--------|------------------------------------------|--------|
| 0x0000  | solar_v          | uint16 | V    | 0.1    | Solar PV array voltage                   | 🔴     |
| 0x0001  | solar_a          | uint16 | A    | 0.01   | Solar PV array current                   | 🔴     |
| 0x0002  | solar_w (low)    | uint32 | W    | 1      | Solar PV instantaneous power (low word)  | 🔴     |
| 0x0040  | battery_v        | uint16 | V    | 0.1    | Battery bank voltage                      | 🔴     |
| 0x0041  | battery_a        | int16  | A    | 0.01   | Battery charge(+)/discharge(-) current   | 🔴     |
| 0x0042  | battery_w (low)  | int32  | W    | 1      | Battery power (neg=discharge)             | 🔴     |
| 0x0044  | battery_soc       | uint16 | %    | 1      | Battery state-of-charge                  | 🔴     |
| 0x0045  | battery_temp_c    | int16  | °C   | 0.1    | Battery temperature                       | 🔴     |
| 0x0060  | grid_v           | uint16 | V    | 0.1    | Grid AC voltage                          | 🔴     |
| 0x0061  | frequency_hz     | uint16 | Hz   | 0.01   | Grid AC frequency                        | 🔴     |
| 0x0062  | inverter_w (low) | uint32 | W    | 1      | Inverter AC output power (low word)      | 🔴     |
| 0x0064  | load_w (low)     | uint32 | W    | 1      | Load consumption power (low word)        | 🔴     |
| 0x0080  | model            | string | —    | —      | Model name string (8 chars)              | 🔴     |
| 0x0088  | rated_power      | uint16 | W    | 1      | Rated power                              | 🔴     |
| 0x0090  | firmware_version | string | —    | —      | Firmware version (4 chars)                | 🔴     |
| 0x00A0  | system_status    | uint16 | —    | 1      | Bitmap status register                    | 🔴     |
| 0x00A1  | panel_temp_c     | int16  | °C   | 0.1    | Panel / MOSFET temperature               | 🔴     |

**Grid power** (`grid_w`) is derived from the power balance equation:

```
grid_w = solar_w − battery_w − inverter_w
```

---

## Installation

```bash
cd backend/drivers/easun_smha
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

---

## CLI Usage

### Simulator (no hardware required)

```bash
# POST synthetic telemetry to local backend every 2 seconds
python -m easun_smha.simulator --simulate --rate=2s

# Custom interval and URL
python -m easun_smha.simulator --simulate --rate=500ms \
    --url=http://192.168.1.50:3000/api/telemetry

# With verbose logging
python -m easun_smha.simulator --simulate -v

# Set bearer token
export INGEST_TOKEN=your_secret_token
python -m easun_smha.simulator --simulate --rate=2s
```

### Live Poller (requires hardware / bridge)

```bash
# Poll a Modbus TCP bridge (e.g. ESP32 on 192.168.1.100:502, unit ID 1)
python -m easun_smha.poller --host=192.168.1.100 --port=502 --unit=1

# Custom poll interval and verbose
python -m easun_smha.poller --host=192.168.1.100 --interval=5s -v

# Override telemetry POST target (default: http://localhost:3000/api/telemetry)
python -m easun_smha.poller --host=192.168.1.100 \
    --target-host=192.168.1.50 --target-port=3000

# Required env vars
export INGEST_TOKEN=your_secret_token
export SMHA_HOST=192.168.1.100
export SMHA_PORT=502
python -m easun_smha.poller --host=$SMHA_HOST --port=$SMHA_PORT
```

---

## Python API

```python
import asyncio
from easun_smha import EASUNSMHAPoller

async def main():
    poller = EASUNSMHAPoller(
        host="192.168.1.100",
        port=502,
        unit=1,
        interval_s=2.0,
    )

    def on_telemetry(telemetry: dict) -> None:
        print(telemetry["solar_w"], telemetry["battery_soc"])

    poller.on_telemetry = on_telemetry
    await poller.start()
    await asyncio.sleep(60)
    await poller.stop()

asyncio.run(main())
```

---

## Telemetry Schema

Matches `backend/src/zodSchemas.ts` `TelemetryInput`:

| Field          | Type   | Description                              |
|----------------|--------|------------------------------------------|
| ts             | string | ISO 8601 UTC timestamp                    |
| inverter_id    | int    | Modbus unit ID (default 1)               |
| solar_v        | float  | PV voltage (V)                           |
| solar_a        | float  | PV current (A)                           |
| solar_w        | float  | PV power (W)                             |
| battery_v      | float  | Battery voltage (V)                      |
| battery_a      | float  | Battery current (+chg / −dis, A)         |
| battery_w      | float  | Battery power (W)                        |
| battery_soc    | float  | State of charge (%)                      |
| inverter_w     | float  | Inverter AC output (W)                   |
| load_w         | float  | Load consumption (W)                     |
| grid_w         | float  | Grid import (+)/export (−) (W)           |
| frequency_hz   | float  | Grid frequency (Hz)                     |
| panel_temp_c   | float  | Panel / MOSFET temperature (°C)          |
| weather        | string | Sky condition label                      |
| source         | string | Fixed: `"easun_smha"`                     |

---

## Contributing Verified Registers

If you have a real SMHA-4KW-U and a Modbus RTU sniffer (e.g. qmodmaster or
an ESP32 running in sniffer mode), please:

1. Record the raw hex responses for each register.
2. Cross-reference with your inverter's manual.
3. Open an issue or PR on the private repo with the verified values.

To test a specific register in isolation:

```python
import asyncio
from pymodbus import AsyncModbusTcpClient

async def probe():
    client = AsyncModbusTcpClient("YOUR_HOST", port=502)
    await asyncio.sleep(1)
    result = await client.read_holding_registers(0x0044, 1, slave=1)
    print(f"battery_soc raw: {result.registers}")
    client.close()

asyncio.run(probe())
```
