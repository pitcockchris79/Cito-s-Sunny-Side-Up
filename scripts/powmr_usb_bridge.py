#!/usr/bin/env python3
"""
PowMr LMV3K24V-H (24VDC 3000W / 80A MPPT / 120VAC hybrid) USB Telemetry Bridge
===============================================================================
Reads the inverter over a direct USB connection (USB Type-A to Type-B printer
cable) and streams decoded telemetry into Sunny Side Up.

    python3 powmr_usb_bridge.py --port auto --baud 9600 \
        --api http://127.0.0.1:3100/api/logs --token <API_TOKEN>

Protocols
    modbus  Modbus RTU, slave 0x01, func 0x03, holding regs 0x0100-0x0115
    qpigs   Voltronic/PowMr ASCII "QPIGS" query
    auto    try Modbus first, fall back to QPIGS if the unit stays silent

Register maps (the two documented layouts disagree - firmware varies)
    ui      matches the app's own Web Serial parser (UsbInverterModal.tsx)
    guide   matches HARDWARE_INTEGRATION_GUIDE.md sub-scenario A2
    auto    score both layouts against plausible 24V-bank / 120VAC values
            and keep the one that looks physically sane

Device selection
    --port auto scans /dev/serial/by-id, /dev/ttyUSB* and /dev/ttyACM*, keeps
    only real USB-serial bridge chips (CP210x, CH34x, FTDI, Prolific) so the
    LTE modem on this box is never poked, then probes candidates and keeps the
    first one that actually answers.
"""

import argparse
import glob
import json
import os
import sys
import time

try:
    import serial
except ImportError:
    print("Error: pyserial not installed. Run: pip install pyserial requests")
    sys.exit(1)

try:
    import requests
except ImportError:
    print("Error: requests not installed. Run: pip install pyserial requests")
    sys.exit(1)


# USB-serial bridge chips a PowMr inverter shows up as.
KNOWN_USB_SERIAL_VENDORS = {"10c4", "1a86", "0403", "067b", "2341", "1a86"}

# How long a device that never answered is ignored before it is re-probed.
SILENT_RETRY_SEC = 5

# USB link flapping counter (the CH340 drops off the bus on its own - the
# inverter's USB link is electrically noisy; a USB 2.0 hub fixes it).
FLAPS = {"count": 0, "since": time.time()}

# How long to wait before re-probing after the link drops. The CH340 needs
# time to finish its reset - hammering the port during that window keeps the
# drop loop alive instead of letting it settle.
BACKOFF = {"seconds": 5}

# Does this unit expose AC/PV telemetry over USB at all? Some models answer
# with only 16 registers of battery data and never report the inverter side.
BATTERY_ONLY = {"seen_ac": False, "only": False}

# Last raw register block, so unknown registers can be mapped while the
# inverter changes state (mains bypass <-> inverter <-> PV charging).
RAW = {"values": []}

# Persistent kWh accumulator (PV, Inverter/AC total, Mains AC, Battery used).
KWH = {
    "pvKwh": 0.0,
    "acTotalKwh": 0.0,
    "acMainsKwh": 0.0,
    "batteryUsedKwh": 0.0,
    "lastTs": None,
    "lastSaved": 0.0,
}


def load_kwh_state(path: str) -> None:
    if not path or not os.path.exists(path):
        return
    try:
        with open(path, "r") as fh:
            saved = json.load(fh)
        for k in ("pvKwh", "acTotalKwh", "acMainsKwh", "batteryUsedKwh"):
            v = saved.get(k)
            if isinstance(v, (int, float)) and v >= 0:
                KWH[k] = float(v)
        print("[i] loaded kWh state from %s (PV=%.3f, AC=%.3f, Mains=%.3f, Batt=%.3f)" % (
            path, KWH["pvKwh"], KWH["acTotalKwh"], KWH["acMainsKwh"], KWH["batteryUsedKwh"]))
    except Exception as err:
        print("[!] could not load kWh state (%s): %s" % (path, err))


def save_kwh_state(path: str) -> None:
    if not path:
        return
    try:
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w") as fh:
            json.dump({
                "pvKwh": round(KWH["pvKwh"], 6),
                "acTotalKwh": round(KWH["acTotalKwh"], 6),
                "acMainsKwh": round(KWH["acMainsKwh"], 6),
                "batteryUsedKwh": round(KWH["batteryUsedKwh"], 6),
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }, fh, indent=2)
        os.replace(tmp, path)
        KWH["lastSaved"] = time.time()
    except Exception as err:
        print("[!] could not save kWh state (%s): %s" % (path, err))


def update_kwh(solar_w: float, ac_w: float, mains_w: float, batt_v: float, batt_a: float, state_path: str) -> None:
    now = time.time()
    prev = KWH["lastTs"]
    KWH["lastTs"] = now
    if prev is None:
        return
    dt = now - prev
    # Ignore negative or huge gaps (e.g. laptop sleep / long disconnect)
    if dt <= 0 or dt > 60.0:
        return
    hrs = dt / 3600.0
    if solar_w > 0:
        KWH["pvKwh"] += (solar_w * hrs) / 1000.0
    if ac_w > 0:
        KWH["acTotalKwh"] += (ac_w * hrs) / 1000.0
    if mains_w > 0:
        KWH["acMainsKwh"] += (mains_w * hrs) / 1000.0
    # Positive battery_amps in this bridge = discharging
    if batt_v and batt_a and batt_a > 0:
        KWH["batteryUsedKwh"] += (batt_v * batt_a * hrs) / 1000.0
    if state_path and (now - KWH["lastSaved"] >= 30.0):
        save_kwh_state(state_path)

# Registers that are signed 16-bit. 0x0102 is the battery current: 65330
# is -206 raw = -20.6 A (charging), not +6533 A. 0x0103 is signed battery temp.
SIGNED_FIELDS = {"battery_amps", "battery_temp_c"}


def note_flap(reason):
    now = time.time()
    if now - FLAPS["since"] > 60:
        FLAPS["since"] = now
        FLAPS["count"] = 0
    FLAPS["count"] += 1
    BACKOFF["seconds"] = min(10, BACKOFF["seconds"] * 2)
    print("[!] USB link dropped (%s) - flap %d in the last minute, re-binding in 1s"
          % (reason, FLAPS["count"]), flush=True)
    if FLAPS["count"] == 3:
        print("[!] USB LINK UNSTABLE - put a USB 2.0 hub between the box and the "
              "inverter, or move to a USB 2.0 port / shorter cable", flush=True)


# --------------------------------------------------------------------------
# Modbus helpers
# --------------------------------------------------------------------------

def crc16(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xA001
            else:
                crc >>= 1
    return crc & 0xFFFF


def modbus_request(slave: int, func: int, addr: int, qty: int) -> bytes:
    body = bytes([slave, func, (addr >> 8) & 0xFF, addr & 0xFF,
                   (qty >> 8) & 0xFF, qty & 0xFF])
    crc = crc16(body)
    return body + bytes([crc & 0xFF, (crc >> 8) & 0xFF])


def modbus_valid(resp: bytes, slave: int) -> bool:
    if len(resp) < 5 or resp[0] != slave:
        return False
    if resp[1] != 0x03:
        return False
    expect = 3 + resp[2] + 2
    if len(resp) < expect:
        return False
    crc_calc = crc16(resp[:expect - 2])
    crc_wire = resp[expect - 2] | (resp[expect - 1] << 8)
    return crc_calc == crc_wire


# --------------------------------------------------------------------------
# Register maps: name -> (register, scale)
# --------------------------------------------------------------------------

MAPS = {
    # Verified SRNE / PowMr POW-LVM3K-24V-H P01 DC Data Area (0x0100-0x010F)
    "ui": {
        "battery_soc":       (0x0100, 1.0),
        "battery_volts":     (0x0101, 0.1),
        "battery_amps":      (0x0102, 0.1),   # signed int16: >0 discharging, <0 charging
        "battery_temp_c":    (0x0103, 0.1),   # signed int16: battery temperature
        "solar_volts":       (0x0107, 0.1),   # Pv1Volt
        "solar_amps":        (0x0108, 0.1),   # Pv1Curr
        "solar_watts":       (0x0109, 1.0),   # Pv1ChargePower
        "pv_total_watts":    (0x010A, 1.0),   # PvTotalPower
        "charge_state":      (0x010B, 1.0),   # ChargeState (0=Off,1=Quick,2=Boost,4=Float,6=LiAct,8=Full)
        "total_charge_watts":(0x010E, 1.0),   # ChargePower (PV + AC charging W)
    },
    # classic Voltronic / PowMr VM III "real time" map
    "classic": {
        "status":          (0x0100, 1.0),
        "battery_volts":   (0x0101, 0.1),
        "battery_amps":    (0x0102, 0.1),
        "grid_volts":      (0x0104, 0.1),
        "grid_freq":       (0x0105, 0.01),
        "ac_volts":        (0x0106, 0.1),
        "ac_freq":         (0x0107, 0.01),
        "ac_watts":        (0x0109, 1.0),
        "load_pct":        (0x010A, 1.0),
        "battery_soc":     (0x010B, 1.0),
        "heatsink_c":      (0x010C, 1.0),
        "solar_amps":      (0x010D, 0.1),
        "solar_volts":     (0x010E, 0.1),
        "battery_temp_c":  (0x010F, 1.0),
    },
    # matches HARDWARE_INTEGRATION_GUIDE.md sub-scenario A2 (partly outside
    # the readable block on this unit - those fields stay empty)
    "guide": {
        "battery_volts":    (0x0101, 0.1),
        "battery_soc":      (0x0102, 1.0),
        "battery_amps":     (0x0104, 0.1),
        "solar_volts":      (0x0107, 0.1),
        "solar_amps":       (0x0108, 0.1),
        "solar_watts":      (0x0109, 1.0),
        "ac_volts":         (0x010E, 0.1),
        "ac_amps":          (0x010F, 0.1),
        "ac_watts":         (0x0110, 1.0),
        "grid_freq":        (0x0111, 0.1),
        "heatsink_c":       (0x0114, 1.0),
        "mppt_heatsink_c":  (0x0115, 1.0),
    },
}

REG_BASE = 0x0100
# The LMV3K24V-H only implements 0x0100-0x010F. Asking for 22 registers
# (0x0100-0x0115) comes back as Modbus exception 02 (illegal data address),
# which is why the original bridge never got a single reply.
REG_COUNT = 16


# --------------------------------------------------------------------------
# QPIGS field layouts: name -> token index by field
# --------------------------------------------------------------------------

QPIGS_LAYOUTS = {
    # standard Voltronic ordering (battV, battA, acV, hz, acW, ...)
    "voltronic": {
        "battery_volts": 0, "battery_amps": 1, "ac_volts": 2, "grid_freq": 3,
        "ac_watts": 4, "battery_soc": 7,
        "heatsink_c": 12, "solar_amps": 13, "solar_volts": 14,
    },
    # ordering quoted in HARDWARE_INTEGRATION_GUIDE.md
    "guide": {
        "ac_volts": 2, "grid_freq": 3, "ac_watts": 4, "battery_volts": 8,
        "battery_amps": 9, "battery_soc": 10, "heatsink_c": 11,
        "solar_amps": 12, "solar_volts": 13,
    },
    # ordering the original bridge script assumed
    "legacy": {
        "ac_volts": 2, "grid_freq": 3, "ac_watts": 5, "battery_volts": 8,
        "battery_soc": 10, "solar_amps": 12, "solar_volts": 13,
    },
}


# --------------------------------------------------------------------------
# Plausibility scoring - used to pick between the competing layouts
# --------------------------------------------------------------------------

def _ok(value, lo, hi):
    return value is not None and lo <= value <= hi


def score(values: dict) -> int:
    s = 0
    if _ok(values.get("battery_volts"), 19.0, 36.0):   s += 3
    if _ok(values.get("ac_volts"), 90.0, 140.0):        s += 3
    if _ok(values.get("grid_freq"), 55.0, 65.0):        s += 2
    if _ok(values.get("battery_soc"), 5.0, 100.0):      s += 3
    if _ok(values.get("solar_volts"), 0.0, 160.0):      s += 2
    if _ok(values.get("solar_amps"), 0.0, 100.0):       s += 1
    if _ok(values.get("ac_watts"), 0.0, 3500.0):        s += 2
    if _ok(values.get("heatsink_c"), 0.0, 120.0):       s += 1
    return s


def parse_modbus_registers(data: bytes, map_name: str) -> dict:
    values = {}
    for field, (reg, scale) in MAPS[map_name].items():
        idx = reg - REG_BASE
        if idx < 0 or idx * 2 + 2 > len(data):
            continue
        raw = int.from_bytes(data[idx * 2:idx * 2 + 2], "big")
        if field in SIGNED_FIELDS and raw >= 0x8000:
            raw -= 0x10000
        values[field] = round(raw * scale, 3)
    return values


# The map that won the last poll - kept unless another one clearly beats
# it, so the dashboard does not flip between layouts on a tie.
ACTIVE_MAP = {"name": None}


def pick_modbus_map(data: bytes, forced: str, prefer: str = None):
    if forced and forced != "auto":
        return forced, parse_modbus_registers(data, forced)
    best_name, best_vals, best_score = "ui", {}, -1
    for name in MAPS:
        vals = parse_modbus_registers(data, name)
        sc = score(vals)
        if sc > best_score:
            best_name, best_vals, best_score = name, vals, sc
    if prefer and prefer in MAPS:
        keep = parse_modbus_registers(data, prefer)
        # Do not flip layouts on a near tie - a flapping link can briefly make
        # any register look odd, and the app's own parser ('ui') is the
        # reference. Only a clear win justifies a switch.
        if score(keep) >= best_score - 2:
            return prefer, keep
    return best_name, best_vals


def pick_qpigs_map(tokens, forced: str):
    if forced and forced != "auto":
        return forced, _qpigs_values(tokens, forced)
    best_name, best_vals, best_score = "voltronic", {}, -1
    for name in QPIGS_LAYOUTS:
        vals = _qpigs_values(tokens, name)
        sc = score(vals)
        if sc > best_score:
            best_name, best_vals, best_score = name, vals, sc
    return best_name, best_vals


def _to_float(tok):
    try:
        return float(tok)
    except (TypeError, ValueError):
        return None


def _qpigs_values(tokens, layout_name: str) -> dict:
    layout = QPIGS_LAYOUTS[layout_name]
    out = {}
    for field, idx in layout.items():
        if idx >= len(tokens):
            continue
        val = _to_float(tokens[idx])
        if val is None:
            continue
        out[field] = val
    return out


# --------------------------------------------------------------------------
# Device discovery
# --------------------------------------------------------------------------

def usb_vid_pid(dev_path: str):
    """(idVendor, idProduct) for the USB device behind a tty, or (None, None)."""
    name = os.path.basename(os.path.realpath(dev_path))
    base = os.path.realpath("/sys/class/tty/%s/device" % name)
    for _ in range(4):
        if not base or base == "/":
            break
        vid_file = os.path.join(base, "idVendor")
        if os.path.exists(vid_file):
            vid = pid = None
            try:
                with open(vid_file) as fh:
                    vid = fh.read().strip()
            except OSError:
                vid = None
            pid_file = os.path.join(base, "idProduct")
            if os.path.exists(pid_file):
                try:
                    with open(pid_file) as fh:
                        pid = fh.read().strip()
                except OSError:
                    pid = None
            return vid, pid
        base = os.path.dirname(base)
    return None, None


def candidate_ports(preferred: str, prefer_pids=None):
    """Serial devices that could be the inverter, preferred one first.

    The PowMr enumerates as a CP2102/CH340 USB-serial bridge, so the tty name
    shifts with replug order - never hardcode /dev/ttyUSB0. Devices that are
    not USB-serial bridge chips (the LTE modem, a console) are skipped.

    prefer_pids pins the chips by USB product id, in preference order:
      7523 = CH340 = the inverter's own USB Type-B port (battery telemetry only)
      5523 = CH341 = a USB-RS485 dongle on the inverter's RJ45 (full telemetry)
    """
    want = [str(x).lower() for x in (prefer_pids or []) if str(x).strip()]
    matched = []
    fallback = []
    cands = []
    if preferred and preferred != "auto":
        cands.append(preferred)
    # Stable udev name for the inverter's own USB port. The ttyUSB number
    # changes on every re-enumeration, so /dev/inverter is the path to open.
    if "/dev/inverter" not in cands:
        cands.append("/dev/inverter")
    cands.extend(sorted(glob.glob("/dev/serial/by-id/*")))
    for pattern in ("/dev/ttyUSB*", "/dev/ttyACM*"):
        cands.extend(sorted(glob.glob(pattern)))

    seen = set()
    out = []
    for c in cands:
        if c in seen or not os.path.exists(c):
            continue
        seen.add(c)
        vid, pid = usb_vid_pid(c)
        if vid and vid.lower() not in KNOWN_USB_SERIAL_VENDORS:
            continue
        low = (pid or "").lower()
        if want and low not in want:
            fallback.append(c)
            continue
        rank = want.index(low) if (want and low in want) else len(want)
        matched.append((rank, c))
    if matched:
        matched.sort(key=lambda item: item[0])
        return [c for _, c in matched]
    return fallback


# --------------------------------------------------------------------------
# Source implementations
# --------------------------------------------------------------------------

def _modbus_read(ser, slave, addr, qty, timeout):
    """One Modbus RTU read -> register payload bytes, or None."""
    ser.reset_input_buffer()
    ser.write(modbus_request(slave, 0x03, addr, qty))
    ser.flush()
    deadline = time.time() + timeout
    buf = bytearray()
    while time.time() < deadline:
        chunk = ser.read(64)
        if chunk:
            buf.extend(chunk)
            if modbus_valid(bytes(buf), slave):
                bytecount = buf[2]
                return bytes(buf[3:3 + bytecount])
    return None


def read_modbus(ser, slave, timeout):
    """Read the inverter's readable register block.

    This unit answers 0x0100 qty=16 and rejects anything wider with
    exception 02, so fall back to two 8-register reads if that changes.
    """
    data = _modbus_read(ser, slave, REG_BASE, REG_COUNT, timeout)
    if data is not None:
        return data
    merged = bytearray()
    for base in (REG_BASE, REG_BASE + 8):
        chunk = _modbus_read(ser, slave, base, 8, timeout)
        if chunk is None:
            break
        merged.extend(chunk)
    return bytes(merged) if merged else None


def read_qpigs(ser, timeout):
    ser.reset_input_buffer()
    ser.write(b"QPIGS\r")
    ser.flush()
    deadline = time.time() + timeout
    buf = bytearray()
    while time.time() < deadline:
        chunk = ser.read(128)
        if not chunk:
            continue
        buf.extend(chunk)
        if b"(" in chunk:
            line = bytes(buf).split(b"(")[-1].split(b")")[0]
            text = "(" + line.decode("ascii", errors="ignore")
            if len(text) > 20:
                return text
    return None


def _s16(v: int) -> int:
    return v - 0x10000 if v >= 0x8000 else v


def _opt_temp_c(raw: int):
    if raw is None or raw == 0 or raw == 0xFFFF:
        return None
    c = round(_s16(raw) * 0.1, 1)
    return c if -40.0 <= c <= 125.0 else None


SRNE_MACHINE_STATES = {
    0: "POWER-ON DELAY",
    1: "STANDBY",
    2: "INITIALIZING",
    3: "SOFT START",
    4: "MAINS BYPASS",
    5: "INVERTER / BATTERY",
    6: "INV -> MAINS",
    7: "MAINS -> INV",
    8: "BATTERY ACTIVATION",
    9: "MANUAL SHUTDOWN",
    10: "FAULT",
}

SRNE_CHARGE_STATES = {
    0: "Charge Off",
    1: "Quick / Bulk",
    2: "Boost / Const Voltage",
    4: "Float",
    6: "Li Battery Activate",
    8: "Full",
}

SRNE_OUT_PRIO = {0: "SOL", 1: "UTI", 2: "SBU", 3: "MIX"}
SRNE_CHG_PRIO = {0: "CSO", 1: "CUB", 2: "SNU", 3: "OSO"}

SLOW_POLL = {"last_ts": 0.0, "stats": None, "cfg_e2": None, "cfg_e0": None, "cfg_sw": None}


def read_srne_inverter_block(ser, slave, timeout) -> dict:
    """Read SRNE/PowMr inverter AC, grid, load, temp, fault & slow-poll blocks.

    Verified against SRNE Energy Storage Inverter Modbus Protocol V1.7-V1.96:
      - 0x0210 (16 regs): MachineState, DC Bus, Mains V/A/Hz, AC V/A/Hz, LoadCurrA (0x0219),
                          LoadW (0x021B), LoadVA (0x021C), LineChgCurr (0x021E), LoadRatio (0x021F)
      - 0x0220 (6 regs):  DC-DC Temp, Inv Heatsink Temp, Transformer Temp, Ambient Temp, Ibuck1 (0x0224)
      - 0x0204 (4 regs):  Active Fault Codes (CurrFcode[0..3])
      - 0xF02D (19 regs): Daily/Lifetime kWh & Ah counters (slow poll every 30s)
      - 0xE204/0xE003/0xE01B/0xE022: Active inverter configuration readback (slow poll every 30s)
    """
    out = {}
    b1 = _modbus_read(ser, slave, 0x0210, 16, timeout)
    if b1 and len(b1) >= 32:
        regs = [int.from_bytes(b1[2 * i:2 * i + 2], "big") for i in range(16)]
        out["machine_state"] = regs[0]                      # 0x0210 MachineState
        out["bus_volts"] = round(regs[2] * 0.1, 1)          # 0x0212 BusVoltSum
        out["mains_volts"] = round(regs[3] * 0.1, 1)        # 0x0213 GridVoltA
        out["mains_amps"] = round(regs[4] * 0.1, 2)         # 0x0214 GridCurrA
        out["grid_freq"] = round(regs[5] * 0.01, 2)         # 0x0215 GridFreq
        out["ac_volts"] = round(regs[6] * 0.1, 1)           # 0x0216 InvVoltA
        out["inv_ind_amps"] = round(regs[7] * 0.1, 2)       # 0x0217 InvCurrA
        out["ac_freq"] = round(regs[8] * 0.01, 2)           # 0x0218 InvFreq
        out["load_amps"] = round(regs[9] * 0.1, 2)          # 0x0219 LoadCurrA (AC load output A)
        out["ac_amps"] = out["load_amps"] if out["load_amps"] > 0 else out["inv_ind_amps"]
        out["ac_watts"] = float(regs[11])                   # 0x021B LoadActivePowerA
        out["ac_va"] = float(regs[12])                      # 0x021C LoadApparentPowerA
        raw_ac_chg_a = round(regs[14] * 0.1, 2)             # 0x021E LineChgCurr (true Mains AC batt charge A)
        out["ac_charge_amps"] = raw_ac_chg_a if (out["mains_amps"] >= 0.1 or out["mains_volts"] >= 50.0) else 0.0
        out["load_pct"] = float(regs[15])                   # 0x021F LoadRatioA

    b2 = _modbus_read(ser, slave, 0x0220, 6, timeout)
    if b2 and len(b2) >= 12:
        tregs = [int.from_bytes(b2[2 * i:2 * i + 2], "big") for i in range(6)]
        out["dcdc_temp_c"] = round(_s16(tregs[0]) * 0.1, 1)         # 0x0220 Tempera (signed)
        out["heatsink_c"] = round(_s16(tregs[1]) * 0.1, 1)          # 0x0221 Temperb (signed)
        t_trans = _opt_temp_c(tregs[2])                             # 0x0222 Temperc (Transformer)
        if t_trans is not None:
            out["transformer_temp_c"] = t_trans
        t_amb = _opt_temp_c(tregs[3])                               # 0x0223 Temperd (Ambient)
        if t_amb is not None:
            out["ambient_temp_c"] = t_amb
        out["pv_batt_charge_amps"] = round(tregs[4] * 0.1, 2)       # 0x0224 Ibuck1 (PV batt-side charge A)

    bf = _modbus_read(ser, slave, 0x0204, 4, timeout)
    if bf and len(bf) >= 8:
        fregs = [int.from_bytes(bf[2 * i:2 * i + 2], "big") for i in range(4)]
        out["fault_codes"] = [c for c in fregs if 0 < c < 256]

    now = time.time()
    if now - SLOW_POLL["last_ts"] >= 30.0:
        SLOW_POLL["last_ts"] = now
        bs = _modbus_read(ser, slave, 0xF02D, 19, timeout)
        if bs and len(bs) >= 38:
            SLOW_POLL["stats"] = [int.from_bytes(bs[2 * i:2 * i + 2], "big") for i in range(19)]
        ce2 = _modbus_read(ser, slave, 0xE204, 12, timeout)
        if ce2 and len(ce2) >= 24:
            SLOW_POLL["cfg_e2"] = [int.from_bytes(ce2[2 * i:2 * i + 2], "big") for i in range(12)]
        ce0 = _modbus_read(ser, slave, 0xE003, 7, timeout)
        if ce0 and len(ce0) >= 14:
            SLOW_POLL["cfg_e0"] = [int.from_bytes(ce0[2 * i:2 * i + 2], "big") for i in range(7)]
        c1b = _modbus_read(ser, slave, 0xE01B, 1, timeout)
        c22 = _modbus_read(ser, slave, 0xE022, 1, timeout)
        if c1b or c22:
            SLOW_POLL["cfg_sw"] = (
                int.from_bytes(c1b[:2], "big") if c1b and len(c1b) >= 2 else 0,
                int.from_bytes(c22[:2], "big") if c22 and len(c22) >= 2 else 0,
            )

    if SLOW_POLL["stats"]:
        out["_stats"] = SLOW_POLL["stats"]
    if SLOW_POLL["cfg_e2"]:
        out["_cfg_e2"] = SLOW_POLL["cfg_e2"]
    if SLOW_POLL["cfg_e0"]:
        out["_cfg_e0"] = SLOW_POLL["cfg_e0"]
    if SLOW_POLL["cfg_sw"]:
        out["_cfg_sw"] = SLOW_POLL["cfg_sw"]

    return out


def poll_once(ser, args, active_protocol):
    """One read attempt -> (values, map_name, protocol) or (None, None, None)."""
    if active_protocol in (None, "modbus"):
        data = read_modbus(ser, args.slave, args.timeout)
        if data is not None:
            RAW["values"] = [int.from_bytes(data[2*i:2*i+2], "big") for i in range(len(data)//2)]
            map_name, values = pick_modbus_map(data, args.map, ACTIVE_MAP["name"])
            if map_name != ACTIVE_MAP["name"]:
                print("[i] register map: %s -> %s" % (ACTIVE_MAP["name"] or "none", map_name))
                ACTIVE_MAP["name"] = map_name
            # Ensure verified SRNE P01 registers (0x0103, 0x0107-0x010B, 0x010E) are populated
            if len(RAW["values"]) >= 16:
                bt = _opt_temp_c(RAW["values"][3])
                if bt is not None:
                    values["battery_temp_c"] = bt
                else:
                    values.pop("battery_temp_c", None)
                pv_v = round(RAW["values"][7] * 0.1, 1)
                pv_a = round(RAW["values"][8] * 0.1, 2)
                pv_w = float(max(RAW["values"][9], RAW["values"][10]))
                values["solar_volts"] = pv_v
                values["solar_amps"] = pv_a
                values["solar_watts"] = pv_w
                values["charge_state"] = int(RAW["values"][11])
                values["total_charge_watts"] = float(RAW["values"][14])
            # Read the 0x0210-0x0225 inverter/AC/temperature + 0x0204 fault block
            inv_extra = read_srne_inverter_block(ser, args.slave, args.timeout)
            if inv_extra:
                values.update(inv_extra)
            return values, map_name, "modbus"
    if active_protocol in (None, "qpigs"):
        text = read_qpigs(ser, args.timeout)
        if text:
            tokens = text.strip("()").split()
            map_name, values = pick_qpigs_map(tokens, args.map)
            return values, map_name, "qpigs"
    return None, None, None


def build_entry(values: dict, protocol: str, map_name: str) -> dict:
    solar_v = values.get("solar_volts", 0.0) or 0.0
    solar_a = values.get("solar_amps", 0.0) or 0.0
    ac_v = values.get("ac_volts", 0.0) or 0.0
    ac_w = values.get("ac_watts", 0.0) or 0.0

    solar_w = values.get("solar_watts")
    if solar_w is None:
        solar_w = round(solar_v * solar_a)
    ac_a = values.get("ac_amps")
    if ac_a is None:
        ac_a = round(ac_w / ac_v, 2) if ac_v > 0 else 0.0

    eff = round((ac_w / solar_w * 100), 1) if solar_w > 0 else 0.0
    entry = {
        "id": "usb-%d" % int(time.time() * 1000),
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "solarVolts": round(solar_v, 2),
        "solarAmps": round(solar_a, 2),
        "solarWatts": round(solar_w, 1),
        "inverterVolts": round(ac_v, 2),
        "inverterAmps": round(ac_a, 2),
        "inverterWatts": round(ac_w, 1),
        "efficiency": eff,
        "lossWatts": max(0.0, round(solar_w - ac_w, 1)),
        "systemMode": "hybrid",
    }
    if values.get("battery_volts") is not None:
        entry["batteryVolts"] = round(values["battery_volts"], 1)
    if values.get("battery_amps") is not None:
        entry["batteryAmps"] = round(values["battery_amps"], 1)
    # Free-form telemetry bag: the UI renders whatever keys are present.
    extra = {"protocol": "powmr_srne" if protocol == "modbus" else protocol}
    machine_state = values.get("machine_state")
    if machine_state is not None:
        ms = int(machine_state)
        extra["machineState"] = ms
        extra["mode"] = SRNE_MACHINE_STATES.get(ms, "STATE %d" % ms)
        extra["mainsBypass"] = (ms == 4)
        extra["inverterOn"] = ms in (3, 5, 6)

    if values.get("charge_state") is not None:
        cs = int(values["charge_state"])
        extra["chargeState"] = cs
        extra["chargeStateLabel"] = SRNE_CHARGE_STATES.get(cs, "Stage %d" % cs)
    if values.get("total_charge_watts") is not None:
        extra["totalChargeWatts"] = round(values["total_charge_watts"], 1)

    if values.get("battery_volts") is not None:
        extra["batteryVolts"] = round(values["battery_volts"], 1)
    if values.get("battery_amps") is not None:
        ba = round(values["battery_amps"], 1)
        extra["batteryAmps"] = ba
        extra["batteryChargeRate"] = round(max(0.0, -ba), 2)
    if values.get("battery_temp_c") is not None:
        extra["batteryTempC"] = round(values["battery_temp_c"], 1)

    # Mains / Grid AC side
    mains_v = values.get("mains_volts")
    mains_a = values.get("mains_amps")
    bv_val = values.get("battery_volts") or 0.0
    ac_chg_a = values.get("ac_charge_amps")
    ac_chg_w = round((ac_chg_a * bv_val) / 0.90, 1) if (ac_chg_a and ac_chg_a > 0.2 and bv_val > 10.0) else 0.0
    if mains_v is not None:
        extra["mainsVolts"] = round(mains_v, 1)
    if mains_a is not None:
        extra["mainsAmps"] = round(mains_a, 2)
    if mains_v is not None and mains_a is not None:
        extra["mainsVA"] = round(mains_v * mains_a, 1)
    if ac_chg_a is not None:
        extra["acChargeAmps"] = round(ac_chg_a, 2)
        extra["acChargeWatts"] = ac_chg_w
    if values.get("grid_freq") is not None:
        extra["gridFreq"] = round(values["grid_freq"], 2)

    bypass_w = round(ac_w, 1) if extra.get("mainsBypass") else 0.0
    extra["acBypassWatts"] = bypass_w
    mains_w = round(bypass_w + ac_chg_w, 1)
    if mains_w <= 0 and mains_v is not None and mains_a is not None and mains_v > 50 and mains_a > 0.05:
        mains_w = round(mains_v * mains_a * 0.92, 1)
    extra["mainsWatts"] = mains_w

    # Inverter / AC output side
    if values.get("ac_volts") is not None:
        extra["inverterVolts"] = round(values["ac_volts"], 1)
    if values.get("inv_ind_amps") is not None:
        extra["inverterInductiveAmps"] = round(values["inv_ind_amps"], 2)
    if values.get("load_amps") is not None:
        extra["loadAmps"] = round(values["load_amps"], 2)
    if values.get("ac_amps") is not None:
        extra["inverterStageAmps"] = 0.0 if extra.get("mainsBypass") else round(values["ac_amps"], 2)
    if values.get("ac_freq") is not None:
        extra["acFreq"] = round(values["ac_freq"], 2)
    if values.get("ac_va") is not None:
        extra["apparentVA"] = round(values["ac_va"], 1)
    if values.get("load_pct") is not None:
        lp = round(values["load_pct"], 1)
        extra["loadPct"] = lp
        extra["loadPercent"] = lp
    if values.get("bus_volts") is not None:
        bv_bus = round(values["bus_volts"], 1)
        extra["busVolts"] = bv_bus
        extra["dcBusVolts"] = bv_bus
    if values.get("dcdc_temp_c") is not None:
        dt_c = round(values["dcdc_temp_c"], 1)
        extra["dcdcTempC"] = dt_c
        extra["mpptHeatsinkC"] = dt_c
    if values.get("heatsink_c") is not None:
        ht_c = round(values["heatsink_c"], 1)
        extra["heatsinkTempC"] = ht_c
        extra["inverterHeatsinkC"] = ht_c
    if values.get("transformer_temp_c") is not None:
        extra["transformerTempC"] = round(values["transformer_temp_c"], 1)
    if values.get("ambient_temp_c") is not None:
        extra["ambientTempC"] = round(values["ambient_temp_c"], 1)
    if values.get("pv_batt_charge_amps") is not None:
        extra["pvBattChargeAmps"] = round(values["pv_batt_charge_amps"], 2)

    if values.get("fault_codes") is not None:
        fc = values["fault_codes"]
        extra["faultCodes"] = ",".join(str(c) for c in fc)
        extra["faultCodeCount"] = len(fc)

    # Slow-polled inverter daily/cumulative counters (0xF02D..0xF03F)
    st = values.get("_stats")
    if st and len(st) >= 19:
        extra["invBattChgTodayAh"] = st[0]
        extra["invBattDischgTodayAh"] = st[1]
        extra["invPvTodayKwh"] = round(st[2] * 0.1, 2)
        extra["invLoadTodayKwh"] = round(st[3] * 0.1, 2)
        extra["invWorkDaysTotal"] = st[4]
        extra["invPvTotalKwh"] = round(((st[12] << 16) | st[11]) * 0.1, 1)
        extra["invLoadTotalKwh"] = round(((st[14] << 16) | st[13]) * 0.1, 1)
        extra["invMainsChgTodayAh"] = st[15]
        extra["invMainsTodayKwh"] = round(st[16] * 0.1, 2)
        extra["invBypassTodayMin"] = st[18]

    # Slow-polled live active settings readback
    bank_mult = 2.0
    ce0 = values.get("_cfg_e0")
    if ce0 and len(ce0) >= 7:
        if ce0[0] in (12, 24, 36, 48):
            bank_mult = ce0[0] / 12.0
            extra["cfgRatedBattVolts"] = ce0[0]
        extra["cfgBatteryType"] = ce0[1]
        if ce0[5] > 0:
            extra["cfgBoostVolts"] = round(ce0[5] * 0.1 * bank_mult, 1)
        if ce0[6] > 0:
            extra["cfgFloatVolts"] = round(ce0[6] * 0.1 * bank_mult, 1)
    ce2 = values.get("_cfg_e2")
    if ce2 and len(ce2) >= 12:
        extra["cfgOutputPriority"] = ce2[0]
        extra["cfgOutputPriorityCode"] = SRNE_OUT_PRIO.get(ce2[0], str(ce2[0]))
        extra["cfgMaxAcChargeAmps"] = round(ce2[1] * 0.1, 1)
        extra["cfgMaxTotalChargeAmps"] = round(ce2[6] * 0.1, 1)
        extra["cfgChargerPriority"] = ce2[11]
        extra["cfgChargerPriorityCode"] = SRNE_CHG_PRIO.get(ce2[11], str(ce2[11]))
    csw = values.get("_cfg_sw")
    if csw:
        if csw[0] > 0:
            extra["cfgBattToUtilVolts"] = round(csw[0] * 0.1 * bank_mult, 1)
        if csw[1] > 0:
            extra["cfgUtilToBattVolts"] = round(csw[1] * 0.1 * bank_mult, 1)

    ac_watts_val = values.get("ac_watts")
    if ac_watts_val is not None:
        extra["acOutputWatts"] = round(ac_watts_val, 1)
        if not extra.get("mainsBypass"):
            extra["inverterStageWatts"] = round(ac_watts_val, 1)
        elif "inverterStageWatts" not in extra:
            extra["inverterStageWatts"] = 0.0

    # PV array side
    extra["pvVolts"] = round(solar_v, 1)
    extra["pvAmps"] = round(solar_a, 2)
    extra["pvWatts"] = round(solar_w, 1)
    if solar_w > 0:
        extra["solarOutputTarget"] = "BATTERY + LOAD" if ac_w > 0 else "BATTERY"
    else:
        extra["solarOutputTarget"] = "IDLE"
    if values.get("battery_volts") is not None and solar_w > 0:
        bv = values["battery_volts"]
        extra["pvToBatteryVolts"] = round(bv, 1)
        extra["pvToBatteryWatts"] = round(solar_w, 1)
        pv_ibuck = values.get("pv_batt_charge_amps")
        extra["pvToBatteryAmps"] = round(pv_ibuck, 2) if (pv_ibuck and pv_ibuck > 0.05) else (round(solar_w / bv, 2) if bv > 0 else 0.0)

    # Accumulated kWh counters
    extra["pvKwh"] = round(KWH["pvKwh"], 3)
    extra["acTotalKwh"] = round(KWH["acTotalKwh"], 3)
    extra["acMainsKwh"] = round(KWH["acMainsKwh"], 3)
    extra["batteryUsedKwh"] = round(KWH["batteryUsedKwh"], 3)

    if extra:
        entry["extra"] = extra
    if values.get("battery_soc") is not None and values["battery_soc"] >= 5:
        # A bank sitting at 24-25V is not at 1% - a low reading here is a
        # mis-mapped register, so drop it instead of posting nonsense.
        entry["batterySoC"] = round(values["battery_soc"], 1)
    if values.get("grid_freq") is not None:
        entry["gridFreq"] = round(values["grid_freq"], 2)
    if values.get("heatsink_c") is not None:
        entry["panelTemp"] = round(values["heatsink_c"], 1)
    note = "PowMr %s/%s: %.1fV PV, %.0fW AC" % (protocol.upper(), map_name, solar_v, ac_w)
    if values.get("battery_volts") is not None:
        note += ", %.1fV Batt" % values["battery_volts"]
    if BATTERY_ONLY["only"]:
        note += " [USB PORT EXPOSES BATTERY DATA ONLY]"
    if extra.get("mainsBypass"):
        note += " [AC MAINS BYPASS]"
    entry["notes"] = note
    return entry


def modbus_write_single(ser, slave: int, addr: int, value: int, timeout: float) -> bool:
    """Modbus RTU function 0x06 (Write Single Register)."""
    req = modbus_request(slave, 0x06, addr, value)
    ser.reset_input_buffer()
    ser.write(req)
    ser.flush()
    deadline = time.time() + timeout
    buf = bytearray()
    while time.time() < deadline:
        chunk = ser.read(16)
        if chunk:
            buf.extend(chunk)
            if len(buf) >= 8 and buf[0] == slave and buf[1] == 0x06:
                return True
            if len(buf) >= 5 and buf[0] == slave and buf[1] == 0x86:
                return False
    return False


def process_pending_writes(ser, args) -> None:
    """Poll /api/inverter/commands for queued Modbus 0x06 register writes."""
    if not args.api or args.dry_run:
        return
    base_url = args.api.rsplit("/api/", 1)[0]
    cmd_url = base_url + "/api/inverter/commands"
    headers = {"Content-Type": "application/json"}
    if args.token:
        headers["Authorization"] = "Bearer %s" % args.token
    try:
        resp = requests.get(cmd_url, headers=headers, timeout=2)
        if resp.status_code != 200:
            return
        cmds = resp.json().get("commands", [])
        if not cmds:
            return
        results = []
        for cmd in cmds:
            addr = int(cmd["addr"])
            val = int(cmd["value"])
            ok = modbus_write_single(ser, args.slave, addr, val, args.timeout)
            print("[i] Modbus write 0x%04X = %d (%s): %s" % (addr, val, cmd.get("label", ""), "OK" if ok else "FAILED"))
            results.append({"id": cmd.get("id"), "addr": addr, "value": val, "ok": ok})
            time.sleep(0.15)
        requests.post(cmd_url + "/ack", json={"results": results}, headers=headers, timeout=2)
        SLOW_POLL["last_ts"] = 0.0
    except Exception:
        pass


def spool_append(spool_path: str, entry: dict) -> None:
    if not spool_path:
        return
    try:
        os.makedirs(os.path.dirname(os.path.abspath(spool_path)), exist_ok=True)
        with open(spool_path, "a") as fh:
            fh.write(json.dumps(entry) + "\n")
    except Exception:
        pass


def flush_spool(args, spool_path: str) -> None:
    """Replay any buffered offline readings once the API is reachable again."""
    if not spool_path or not os.path.exists(spool_path):
        return
    try:
        with open(spool_path, "r") as fh:
            lines = [ln.strip() for ln in fh if ln.strip()]
        if not lines:
            return
        batch = []
        for ln in lines[:100]:
            try:
                batch.append(json.loads(ln))
            except Exception:
                pass
        if not batch:
            return
        headers = {"Content-Type": "application/json"}
        if args.token:
            headers["Authorization"] = "Bearer %s" % args.token
        resp = requests.post(args.api, json={"logs": batch}, headers=headers, timeout=5)
        if resp.status_code < 400:
            remaining = lines[100:]
            if remaining:
                with open(spool_path + ".tmp", "w") as fh:
                    fh.write("\n".join(remaining) + "\n")
                os.replace(spool_path + ".tmp", spool_path)
            else:
                os.remove(spool_path)
            print("[i] synced %d buffered offline readings (%d remaining)" % (len(batch), len(remaining)))
    except Exception:
        pass


def post_entry(args, entry) -> bool:
    headers = {"Content-Type": "application/json"}
    if args.token:
        headers["Authorization"] = "Bearer %s" % args.token
    try:
        resp = requests.post(args.api, json={"logs": [entry]}, headers=headers, timeout=5)
        if resp.status_code == 401:
            print("[!] API said 401 Unauthorized - check --token against API_TOKEN")
            return False
        if resp.status_code >= 400:
            print("[!] API returned HTTP %s" % resp.status_code)
            spool_append(args.spool_file, entry)
            return False
        flush_spool(args, args.spool_file)
        return True
    except Exception as err:
        print("[!] POST failed (buffered offline): %s" % err)
        spool_append(args.spool_file, entry)
        return False


def post_link_status(args, payload) -> None:
    """Tell the server what the inverter link is doing so the UI can show it."""
    if not args.link_status_url:
        return
    headers = {"Content-Type": "application/json"}
    if args.token:
        headers["Authorization"] = "Bearer %s" % args.token
    try:
        requests.post(args.link_status_url, json=payload, headers=headers, timeout=3)
    except Exception:
        pass


def open_serial(port, baud, timeout):
    ser = serial.Serial()
    ser.port = port
    ser.baudrate = baud
    ser.bytesize = serial.EIGHTBITS
    ser.parity = serial.PARITY_NONE
    ser.stopbits = serial.STOPBITS_ONE
    ser.timeout = timeout
    ser.open()
    return ser


def main():
    p = argparse.ArgumentParser(description="PowMr LMV3K24V-H USB telemetry bridge")
    p.add_argument("--port", default="auto", help="serial device or 'auto'")
    p.add_argument("--baud", type=int, default=9600, help="baud rate (default 9600)")
    p.add_argument("--api", default="http://127.0.0.1:3100/api/logs", help="Sunny Side Up logs endpoint")
    p.add_argument("--token", default="", help="API_TOKEN bearer value")
    p.add_argument("--interval", type=float, default=3.0, help="poll interval seconds")
    p.add_argument("--timeout", type=float, default=2.0, help="per-request timeout seconds")
    p.add_argument("--slave", type=int, default=1, help="modbus slave id")
    p.add_argument("--protocol", choices=["auto", "modbus", "qpigs"], default="auto")
    p.add_argument("--map", choices=["auto", "ui", "guide"], default="auto")
    p.add_argument("--dry-run", action="store_true", help="parse and print, do not POST")
    p.add_argument("--link-status-url", default=os.environ.get("POWMR_LINK_STATUS_URL", ""),
                   help="server endpoint that receives the live link state")
    p.add_argument("--usb-pid", default=os.environ.get("POWMR_USB_PID", "7523,5523"),
                   help="USB product ids to pin, in preference order (7523=CH340 direct USB, 5523=CH341 RS485 dongle)")
    p.add_argument("--kwh-state", default=os.environ.get("POWMR_KWH_STATE", os.path.expanduser("~/.local/share/sunny-side-up/kwh_state.json")),
                   help="path to persist accumulated PV/Inverter/Mains kWh counters")
    p.add_argument("--spool-file", default=os.environ.get("POWMR_SPOOL_FILE", os.path.expanduser("~/.local/share/sunny-side-up/pending_logs.jsonl")),
                   help="local offline buffer for readings when API is unreachable")
    args = p.parse_args()
    load_kwh_state(args.kwh_state)

    print("=" * 70)
    print(" SUNNY SIDE UP - POWMR LMV3K24V-H USB BRIDGE")
    print(" Port: %s | %d baud 8N1 | protocol=%s map=%s | usb-pid=%s"
          % (args.port, args.baud, args.protocol, args.map, args.usb_pid))
    print(" API: %s" % args.api)
    print("=" * 70)

    ser = None
    active_port = None
    active_protocol = None if args.protocol == "auto" else args.protocol
    silent_ports = {}
    silent_rounds = 0

    while True:
        try:
            if ser is None or not ser.is_open:
                ser = None
                active_port = None
                ports = candidate_ports(args.port, [x for x in str(args.usb_pid).split(",") if x.strip()])
                for path in ports:
                    if time.time() - silent_ports.get(path, 0) < SILENT_RETRY_SEC:
                        continue
                    try:
                        cand = open_serial(path, args.baud, args.timeout)
                    except Exception:
                        continue
                    values, map_name, used = poll_once(cand, args, active_protocol)
                    if values is None:
                        try:
                            cand.close()
                        except Exception:
                            pass
                        silent_ports[path] = time.time()
                        note_flap("no reply from %s" % path)
                        continue
                    ser = cand
                    active_port = path
                    print("[OK] %s answered (%s) on %s" % (used.upper(), map_name, path))
                    break

                if ser is None:
                    silent_rounds += 1
                    if silent_rounds == 1 or silent_rounds % 20 == 0:
                        print("[i] waiting for a PowMr on USB (candidates: %s)"
                              % (", ".join(ports) if ports else "none"))
                    time.sleep(max(args.interval, BACKOFF["seconds"]))
                    continue

            values, map_name, used = poll_once(ser, args, active_protocol)
            if used == "modbus":
                process_pending_writes(ser, args)

            if values is None:
                silent_rounds += 1
                if silent_rounds >= 3:
                    print("[!] no reply from %s - rotating device" % active_port)
                    try:
                        ser.close()
                    except Exception:
                        pass
                    ser = None
                    silent_ports[active_port] = time.time()
                    note_flap("no reply from %s" % active_port)
                    silent_rounds = 0
                    time.sleep(args.interval)
                    continue
                time.sleep(args.interval)
                continue

            if used and active_protocol != used:
                active_protocol = used
                print("[i] protocol locked to %s" % used.upper())

            entry = build_entry(values, used, map_name)
            extra_bag = entry.get("extra", {})
            update_kwh(
                entry.get("solarWatts", 0.0),
                entry.get("inverterWatts", 0.0),
                extra_bag.get("mainsWatts", 0.0),
                entry.get("batteryVolts", 0.0),
                entry.get("batteryAmps", 0.0),
                args.kwh_state,
            )
            extra_bag["pvKwh"] = round(KWH["pvKwh"], 3)
            extra_bag["acTotalKwh"] = round(KWH["acTotalKwh"], 3)
            extra_bag["acMainsKwh"] = round(KWH["acMainsKwh"], 3)
            extra_bag["batteryUsedKwh"] = round(KWH["batteryUsedKwh"], 3)
            BACKOFF["seconds"] = 5
            # Consecutive reads with every AC/PV register at zero => this port
            # only carries battery telemetry.
            ac_keys = ("ac_volts", "ac_watts", "ac_amps", "grid_freq",
                        "solar_volts", "solar_amps", "load_pct")
            # Sticky: this port is only "battery only" if it has NEVER
            # reported AC/PV data. A zero right now just means the inverter
            # is idle - that is not the same thing.
            if values and any((values.get(k) or 0) != 0 for k in ac_keys):
                BATTERY_ONLY["seen_ac"] = True
            BATTERY_ONLY["only"] = not BATTERY_ONLY["seen_ac"]
            post_link_status(args, {
                "state": "connected",
                "port": active_port,
                "protocol": used,
                "map": map_name,
                "lastReadingAt": entry["timestamp"],
                "batteryVolts": entry.get("batteryVolts"),
                "batteryOnly": BATTERY_ONLY["only"],
                "raw": RAW["values"],
                "flaps": FLAPS["count"],
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            })
            if args.dry_run:
                print("[dry] %s" % json.dumps(entry))
            else:
                ok = post_entry(args, entry)
                print("[%s] %s | PV %.1fV %.1fA %.0fW -> AC %.1fV %.0fW (%.1f%%) | Batt %s%% %s%s" % (
                    time.strftime("%H:%M:%S"), used.upper(),
                    entry["solarVolts"], entry["solarAmps"], entry["solarWatts"],
                    entry["inverterVolts"], entry["inverterWatts"], entry["efficiency"],
                    entry.get("batterySoC", "-"), entry.get("notes", ""),
                    "" if ok else "  [POST FAILED]"))
            silent_rounds = 0
            time.sleep(args.interval)

        except KeyboardInterrupt:
            print("\nShutting down bridge...")
            save_kwh_state(args.kwh_state)
            break
        except serial.SerialException as err:
            note_flap(err)
            post_link_status(args, {
                "state": "degraded",
                "port": active_port,
                "lastError": str(err),
                "flaps": FLAPS["count"],
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            })
            try:
                if ser:
                    ser.close()
            except Exception:
                pass
            if active_port:
                silent_ports.pop(active_port, None)
            ser = None
            active_port = None
            time.sleep(1.0)
        except Exception as err:
            # Any serial-layer failure means the handle is suspect. A
            # re-enumerated CH340 leaves the old fd dead and pyserial reports
            # that as a bare Exception (not an OSError), so reset on EVERY
            # error and re-resolve the device by VID:PID on the next pass.
            print("[!] %s (%s)" % (err, type(err).__name__))
            note_flap(err)
            post_link_status(args, {
                "state": "degraded",
                "port": active_port,
                "lastError": str(err),
                "flaps": FLAPS["count"],
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            })
            try:
                if ser:
                    ser.close()
            except Exception:
                pass
            if active_port:
                silent_ports.pop(active_port, None)
            ser = None
            active_port = None
            # ENODEV (-19) means the device was re-enumerated: the udev
            # symlink needs a moment to re-bind, so wait ~1s and reopen it.
            time.sleep(1.0)
            continue


if __name__ == "__main__":
    main()
