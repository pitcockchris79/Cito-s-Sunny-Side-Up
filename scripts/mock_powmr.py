#!/usr/bin/env python3
"""
Mock PowMr LMV3K24V-H on a pseudo-terminal - test harness for the USB bridge.

Creates a PTY, answers Modbus RTU (slave 1, regs 0x0100-0x0115) and QPIGS
with plausible 24V-bank / 120VAC values, and prints the slave device path so
the bridge can be pointed at it:

    python3 mock_powmr.py
    -> /dev/pts/7

    python3 powmr_usb_bridge.py --port /dev/pts/7 --dry-run
"""

import os
import pty
import select
import sys
import termios
import time
import tty

# Register block written on the 'ui' map (matches UsbInverterModal.tsx).
# 24V bank at 27.2V / 88%, 68.4V PV array at 22.8A, 120.0VAC @ 1488W.
UI_REGS = {
    0x0100: 88,     # battery SoC %
    0x0101: 272,    # battery voltage 0.1V -> 27.2V
    0x0102: 573,    # battery charge current 0.1A -> 57.3A
    0x0109: 684,    # PV voltage 0.1V -> 68.4V
    0x010A: 228,    # PV current 0.1A -> 22.8A
    0x010C: 1200,   # AC voltage 0.1V -> 120.0V
    0x010D: 6000,   # AC frequency 0.01Hz -> 60.00Hz
    0x010E: 1488,   # AC active power W
    0x0113: 50,     # load percent
    0x0115: 38,     # heatsink temp C
}

QPIGS_REPLY = (
    "(027.2 057.3 120.0 60.0 1488 1488 050 088 000 027.2 057 088 0038 "
    "022.8 068.4 120.0 60.0 027.2 12.4 1488 50.00 0.00 0.00)\r\n"
)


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


def build_registers() -> bytes:
    out = bytearray()
    for reg in range(0x0100, 0x0116):
        out.extend(UI_REGS.get(reg, 0).to_bytes(2, "big"))
    return bytes(out)


def main():
    master_fd, slave_fd = pty.openpty()
    tty.setraw(slave_fd)
    termios.tcflush(slave_fd, termios.TCIOFLUSH)
    path = os.ttyname(slave_fd)
    print(path, flush=True)

    while True:
        try:
            ready, _, _ = select.select([master_fd], [], [], 1.0)
        except OSError:
            break
        if not ready:
            continue
        try:
            data = os.read(master_fd, 128)
        except OSError:
            break
        if not data:
            continue

        if data.startswith(b"QPIGS"):
            os.write(master_fd, QPIGS_REPLY.encode("ascii"))
            continue

        if len(data) >= 6 and data[0] == 0x01 and data[1] == 0x03:
            addr = int.from_bytes(data[2:4], "big")
            qty = int.from_bytes(data[4:6], "big")
            regs = build_registers()[((addr - 0x0100) * 2):((addr - 0x0100 + qty) * 2)]
            body = bytes([0x01, 0x03, len(regs)]) + regs
            crc = crc16(body)
            os.write(master_fd, body + bytes([crc & 0xFF, (crc >> 8) & 0xFF]))
            continue

        # Unknown frame - echo a QPIGS style NAK so the bridge does not hang.
        os.write(master_fd, b"(NA NA NA NA NA NA NA NA NA NA NA NA NA NA)\r\n")


if __name__ == "__main__":
    main()
