#!/usr/bin/env python3
"""
PowMr 24VDC 3000W Inverter (80A MPPT, 120VAC) USB Polling Bridge
================================================================
Connects your laptop/PC/Raspberry Pi to the PowMr Inverter via a standard
USB printer cable (USB Type-A to Type-B) and streams decoded telemetry
directly into Sunny Side Up.

Setup:
    pip install pyserial requests

Run:
    python powmr_usb_bridge.py --port COM3           # Windows
    python powmr_usb_bridge.py --port /dev/ttyUSB0   # Linux / Raspberry Pi
    python powmr_usb_bridge.py --port /dev/tty.usbserial* # macOS
"""

import sys
import time
import argparse
import requests
try:
    import serial
except ImportError:
    print("Error: pyserial library not installed. Run 'pip install pyserial requests'")
    sys.exit(1)

def main():
    parser = argparse.ArgumentParser(description="PowMr 24V 3000W USB Telemetry Bridge")
    parser.add_argument("--port", default="COM3", help="Serial port (e.g. COM3 or /dev/ttyUSB0)")
    parser.add_argument("--baud", type=int, default=9600, help="Baud rate (default: 9600)")
    parser.add_argument("--api", default="http://localhost:3000/api/logs", help="Sunny Side Up API URL")
    parser.add_argument("--interval", type=float, default=3.0, help="Polling interval in seconds")
    parser.add_argument("--protocol", choices=["modbus", "qpigs"], default="modbus", help="Protocol mode")
    args = parser.parse_args()

    print("=================================================================")
    print(" SUNNY SIDE UP - POWMR 24V 3000W USB BRIDGE (80A MPPT, 120VAC)")
    print(f" Port: {args.port} | Baud: {args.baud} 8N1 | Protocol: {args.protocol.upper()}")
    print(f" Target API: {args.api}")
    print("=================================================================")

    try:
        ser = serial.Serial(args.port, args.baud, timeout=2)
        print(f"[OK] Connected to PowMr USB Virtual COM port on {args.port}!")
    except Exception as e:
        print(f"[FAIL] Could not open port {args.port}: {e}")
        print("Tip: Check Device Manager (Windows) or 'ls /dev/tty*' (Linux/Mac).")
        print("Ensure the PowMr Inverter is turned ON and the USB printer cable is firmly seated.")
        sys.exit(1)

    while True:
        try:
            if args.protocol == "modbus":
                # Modbus RTU: Read Holding Registers 0x0100 - 0x0115 (Slave 1, Func 0x03)
                # Frame: [0x01, 0x03, 0x01, 0x00, 0x00, 0x16, 0x44, 0x32]
                ser.write(bytes([0x01, 0x03, 0x01, 0x00, 0x00, 0x16, 0x44, 0x32]))
                time.sleep(0.3)
                res = ser.read(49)
                if len(res) >= 25 and res[1] == 0x03:
                    batt_soc = int.from_bytes(res[3:5], 'big')
                    batt_v = int.from_bytes(res[5:7], 'big') * 0.1
                    pv_v = int.from_bytes(res[21:23], 'big') * 0.1
                    pv_a = int.from_bytes(res[23:25], 'big') * 0.1
                    pv_w = round(pv_v * pv_a)
                    ac_v = int.from_bytes(res[27:29], 'big') * 0.1
                    grid_hz = int.from_bytes(res[29:31], 'big') * 0.01
                    ac_w = int.from_bytes(res[31:33], 'big')
                    ac_a = round(ac_w / ac_v, 2) if ac_v > 0 else 0
                    eff = round((ac_w / pv_w * 100), 1) if pv_w > 0 else 0
                    loss = max(0, pv_w - ac_w)

                    log_entry = {
                        "id": f"usb-{int(time.time()*1000)}",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "solarVolts": pv_v,
                        "solarAmps": pv_a,
                        "solarWatts": pv_w,
                        "inverterVolts": ac_v,
                        "inverterAmps": ac_a,
                        "inverterWatts": ac_w,
                        "efficiency": eff,
                        "lossWatts": loss,
                        "gridFreq": grid_hz,
                        "batterySoC": batt_soc,
                        "systemMode": "hybrid",
                        "notes": f"PowMr USB Link: {pv_v}V PV, {batt_v}V Batt, {ac_w}W AC Output"
                    }

                    try:
                        resp = requests.post(args.api, json={"logs": [log_entry]}, timeout=2)
                        print(f"[{time.strftime('%H:%M:%S')}] PV: {pv_v}V @ {pv_a}A ({pv_w}W) -> AC: {ac_v}V @ {ac_w}W ({eff}% Eff) | Batt: {batt_soc}% -> Synced ({resp.status_code})")
                    except Exception as err:
                        print(f"[{time.strftime('%H:%M:%S')}] Telemetry parsed but API POST failed: {err}")

            elif args.protocol == "qpigs":
                # QPIGS ASCII query
                ser.write(b"QPIGS\r")
                time.sleep(0.3)
                line = ser.readline().decode('ascii', errors='ignore').strip()
                if line.startswith("(") and len(line) > 30:
                    tokens = line[1:].split()
                    if len(tokens) >= 14:
                        ac_v = float(tokens[2])
                        grid_hz = float(tokens[3])
                        ac_w = int(tokens[5])
                        batt_v = float(tokens[8])
                        batt_soc = int(tokens[10])
                        pv_a = float(tokens[12])
                        pv_v = float(tokens[13])
                        pv_w = round(pv_v * pv_a)
                        ac_a = round(ac_w / ac_v, 2) if ac_v > 0 else 0
                        eff = round((ac_w / pv_w * 100), 1) if pv_w > 0 else 0

                        log_entry = {
                            "id": f"usb-{int(time.time()*1000)}",
                            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                            "solarVolts": pv_v, "solarAmps": pv_a, "solarWatts": pv_w,
                            "inverterVolts": ac_v, "inverterAmps": ac_a, "inverterWatts": ac_w,
                            "efficiency": eff, "lossWatts": max(0, pv_w - ac_w),
                            "gridFreq": grid_hz, "batterySoC": batt_soc, "systemMode": "hybrid"
                        }
                        requests.post(args.api, json={"logs": [log_entry]}, timeout=2)
                        print(f"[{time.strftime('%H:%M:%S')}] QPIGS: PV {pv_w}W -> AC {ac_w}W -> Logged!")

            time.sleep(args.interval)
        except KeyboardInterrupt:
            print("\nShutting down bridge...")
            break
        except Exception as e:
            print(f"[WARN] Error during poll: {e}")
            time.sleep(args.interval)

    ser.close()

if __name__ == "__main__":
    main()
