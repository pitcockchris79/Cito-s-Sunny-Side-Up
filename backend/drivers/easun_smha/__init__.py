"""
easun_smha — EASUN SMHA-4KW-U Hybrid Inverter Driver
====================================================

A pure-Python 3 async driver that polls an EASUN SMHA-4KW-U over Modbus TCP
(via an RS485<->TCP bridge) and produces normalised telemetry dicts matching
the backend ``TelemetryInput`` Zod schema.

Submodules
----------
poller     — AsyncModbusTcpClient poller with a configurable callback.
registers  — Register map with verified/unverified flags.
simulator  — Synthetic irradiance-based telemetry generator for testing.
"""

from .poller import EASUNSMHAPoller
from .registers import REGISTER_MAP, TELEMETRY_REGISTER_NAMES, Register, RegisterType

__all__ = [
    "EASUNSMHAPoller",
    "REGISTER_MAP",
    "TELEMETRY_REGISTER_NAMES",
    "Register",
    "RegisterType",
]

__version__ = "0.1.0"
