"""
EASUN SMHA-4KW-U Register Map
=============================

All registers are Modbus holding registers (function code 0x03), unit ID 1.

VERIFIED REGISTERS: Confirmed from hardware guide or EASUN public documentation.
UNVERIFIED REGISTERS: Derived from common EASUN/SRNE hybrid-inverter register
layouts. The poller will log a warning and return None for unverified registers
rather than fabricating data.

The SMHA-4KW-U exposes RS485 via a USB-B "Comm" port. Pinout (per EASUN docs):
    Pin 1: RS485-A (+)
    Pin 2: RS485-B (-)
    Pin 3: GND
    Pin 4: NC
USB-B shell: chassis GND (optional shield drain)

Typical Modbus TCP<->RS485 bridge: ESP32 running ModbusMaster in TCP-client
mode, or a USB-to-RS485 adapter on a local server.  Baud 9600 8N1.
"""

from dataclasses import dataclass
from enum import Enum
from typing import Optional


class RegisterType(str, Enum):
    UINT16 = "uint16"
    INT16  = "int16"
    UINT32 = "uint32"   # two consecutive registers, high word first
    INT32  = "int32"    # two consecutive registers, high word first
    FLOAT  = "float32"  # two consecutive registers, IEEE-754
    STRING = "string"   # N consecutive registers


@dataclass
class Register:
    address:     int
    name:        str
    type:        RegisterType
    unit:        str          # "" means dimensionless
    scale:       float        # divide raw value by this; multiply to display
    description: str
    verified:    bool         # False = unverified, will return None in polling

    # For multi-register types, how many uint16 words does this register consume?
    word_count:  int = 1

    # For uint/int32 fields, which address holds the high word?
    # We store the LOW address here; the next word is high.
    high_word_addr: Optional[int] = None


# ---------------------------------------------------------------------------
# Solar / PV section  (address base 0x0000)
# ---------------------------------------------------------------------------

PV_VOLTAGE = Register(
    address=0x0000, name="solar_v", type=RegisterType.UINT16,
    unit="V", scale=0.1,
    description="Solar PV array voltage",
    verified=False,
)

PV_CURRENT = Register(
    address=0x0001, name="solar_a", type=RegisterType.UINT16,
    unit="A", scale=0.01,
    description="Solar PV array current",
    verified=False,
)

PV_POWER_LOW = Register(
    address=0x0002, name="solar_w", type=RegisterType.UINT32,
    unit="W", scale=1.0,
    description="Solar PV instantaneous power (low word)",
    verified=False,
    word_count=2, high_word_addr=0x0003,
)

# ---------------------------------------------------------------------------
# Battery section  (address base 0x0040)
# ---------------------------------------------------------------------------

BATTERY_VOLTAGE = Register(
    address=0x0040, name="battery_v", type=RegisterType.UINT16,
    unit="V", scale=0.1,
    description="Battery bank voltage",
    verified=False,
)

BATTERY_CURRENT = Register(
    address=0x0041, name="battery_a", type=RegisterType.INT16,
    unit="A", scale=0.01,
    description="Battery charge (+) / discharge (-) current",
    verified=False,
)

BATTERY_POWER_LOW = Register(
    address=0x0042, name="battery_w", type=RegisterType.INT32,
    unit="W", scale=1.0,
    description="Battery instantaneous power (low word); negative = discharging",
    verified=False,
    word_count=2, high_word_addr=0x0043,
)

BATTERY_SOC = Register(
    address=0x0044, name="battery_soc", type=RegisterType.UINT16,
    unit="%", scale=1.0,
    description="Battery state-of-charge estimate",
    verified=False,
)

BATTERY_TEMP = Register(
    address=0x0045, name="battery_temp_c", type=RegisterType.INT16,
    unit="°C", scale=0.1,
    description="Battery temperature (signed)",
    verified=False,
)

# ---------------------------------------------------------------------------
# Grid / Inverter section  (address base 0x0060)
# ---------------------------------------------------------------------------

GRID_VOLTAGE = Register(
    address=0x0060, name="grid_v", type=RegisterType.UINT16,
    unit="V", scale=0.1,
    description="Grid AC voltage",
    verified=False,
)

GRID_FREQUENCY = Register(
    address=0x0061, name="frequency_hz", type=RegisterType.UINT16,
    unit="Hz", scale=0.01,
    description="Grid AC frequency",
    verified=False,
)

INVERTER_POWER_LOW = Register(
    address=0x0062, name="inverter_w", type=RegisterType.UINT32,
    unit="W", scale=1.0,
    description="Inverter AC output power (low word)",
    verified=False,
    word_count=2, high_word_addr=0x0063,
)

LOAD_POWER_LOW = Register(
    address=0x0064, name="load_w", type=RegisterType.UINT32,
    unit="W", scale=1.0,
    description="Load consumption power (low word)",
    verified=False,
    word_count=2, high_word_addr=0x0065,
)

# ---------------------------------------------------------------------------
# Device info section  (read-only, informational)
# ---------------------------------------------------------------------------

DEVICE_MODEL = Register(
    address=0x0080, name="model", type=RegisterType.STRING,
    unit="", scale=1.0,
    description="Inverter model string (8 chars)",
    verified=False,
    word_count=8,
)

DEVICE_RATED_POWER = Register(
    address=0x0088, name="rated_power", type=RegisterType.UINT16,
    unit="W", scale=1.0,
    description="Rated power in watts",
    verified=False,
)

DEVICE_FIRMWARE = Register(
    address=0x0090, name="firmware_version", type=RegisterType.STRING,
    unit="", scale=1.0,
    description="Firmware version string (4 chars)",
    verified=False,
    word_count=4,
)

# ---------------------------------------------------------------------------
# Operating status  (bitmapped, informational)
# ---------------------------------------------------------------------------

SYSTEM_STATUS = Register(
    address=0x00A0, name="system_status", type=RegisterType.UINT16,
    unit="", scale=1.0,
    description=(
        "System operating status bitmap. Known bits (unverified): "
        "b0=grid-connected, b1=battery-charging, b2=inverter-on, "
        "b3=overload, b4=fault"
    ),
    verified=False,
)

PANEL_TEMP = Register(
    address=0x00A1, name="panel_temp_c", type=RegisterType.INT16,
    unit="°C", scale=0.1,
    description="Panel / mosfet temperature",
    verified=False,
)


# ---------------------------------------------------------------------------
# Full registry (ordered by address)
# ---------------------------------------------------------------------------

REGISTER_MAP: dict[str, Register] = {
    r.name: r
    for r in [
        PV_VOLTAGE, PV_CURRENT, PV_POWER_LOW,
        BATTERY_VOLTAGE, BATTERY_CURRENT, BATTERY_POWER_LOW,
        BATTERY_SOC, BATTERY_TEMP,
        GRID_VOLTAGE, GRID_FREQUENCY, INVERTER_POWER_LOW, LOAD_POWER_LOW,
        DEVICE_MODEL, DEVICE_RATED_POWER, DEVICE_FIRMWARE,
        SYSTEM_STATUS, PANEL_TEMP,
    ]
}

# Registers needed for the normalised telemetry output
# (subset of full map — all others are informational)
TELEMETRY_REGISTER_NAMES = frozenset([
    "solar_v", "solar_a", "solar_w",
    "battery_v", "battery_a", "battery_w", "battery_soc",
    "inverter_w", "load_w", "frequency_hz", "panel_temp_c",
])
