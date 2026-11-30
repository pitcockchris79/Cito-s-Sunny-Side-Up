#!/usr/bin/env python3
"""
Sunny Side Up — Small-Batch Factory Flash & Hardware Loopback QA Tester
=======================================================================
Pre-ship bench verification script for all 3 hardware variants:
  - usb_otg        (PowMr / SRNE / Voltronic / Growatt USB-B)
  - rs485          (EG4 / LuxPower / Deye / Sol-Ark / SRNE / Growatt isolated RS-485)
  - rs232_vedirect (Voltronic RJ45 RS-232 / Victron VE.Direct isolated UART)

Usage examples:
  # 1. Flash via USB + run full multi-baud (2400/9600/19200) hardware loopback QA:
  python3 scripts/factory_qa.py --port /dev/ttyACM0 --host 192.168.4.1 --variant rs485 --serial SSU-2026-0001

  # 2. Test an already-flashed board on LAN (with TX2<->RX2 loopback jumper installed):
  python3 scripts/factory_qa.py --skip-flash --host 192.168.0.176 --variant usb_otg

  # 3. Non-invasive live check on an installed unit (skips UART loopback so inverter isn't disturbed):
  python3 scripts/factory_qa.py --skip-flash --no-loopback --host 192.168.0.176 --server http://127.0.0.1:3100
"""

from __future__ import annotations

import argparse
import csv
import datetime
import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
FW_DIR = REPO_ROOT / "firmware" / "esp32s3_powmr_wifi"
QA_LOG_CSV = REPO_ROOT / "qa_log.csv"

ALL_PROTOCOLS = [
    ("powmr_srne", "powmr-lmv3k24v-h"),
    ("voltronic_qpigs", "eg4-3000ehv-48"),
    ("luxpower_eg4", "eg4-6000xp"),
    ("deye_solark", "solark-12k"),
    ("growatt_modbus", "growatt-spf-3000tl-lvm"),
    ("victron_vedirect", "victron-smartsolar-mppt"),
]


def http_json(url: str, method: str = "GET", payload: dict | None = None, timeout: float = 6.0) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(body)
        except Exception:
            return e.code, {"error": body}


def find_pio() -> str:
    home_pio = pathlib.Path.home() / ".platformio" / "penv" / "bin" / "pio"
    if home_pio.exists():
        return str(home_pio)
    return "pio"


def flash_board(port: str) -> None:
    pio = find_pio()
    print(f"[1/4] Flashing universal ESP32-S3 firmware to {port}...")
    cmd = [pio, "run", "-t", "upload", "--upload-port", port]
    res = subprocess.run(cmd, cwd=str(FW_DIR))
    if res.returncode != 0:
        raise RuntimeError(f"PlatformIO flash failed with exit code {res.returncode}")
    print("[1/4] Flash OK — waiting 6s for ESP32-S3 reboot...")
    time.sleep(6)


def wait_for_selftest(host: str, run_loopback: bool, retries: int = 8) -> tuple[int, dict]:
    base = host if host.startswith("http") else f"http://{host}"
    qs = "" if run_loopback else "?loopback=0"
    url = f"{base.rstrip('/')}/api/test/selftest{qs}"
    last_err = None
    for attempt in range(1, retries + 1):
        try:
            return http_json(url, timeout=8.0)
        except Exception as e:
            last_err = e
            print(f"      Waiting for {url} (attempt {attempt}/{retries})...")
            time.sleep(2)
    raise RuntimeError(f"Could not reach {url}: {last_err}")


def verify_server_protocols(server_url: str) -> bool:
    base = server_url.rstrip("/")
    all_ok = True
    print(f"[3/4] Verifying all 6 inverter protocol parsers against {base}...")
    for proto, model_id in ALL_PROTOCOLS:
        _, exp = http_json(f"{base}/api/debug/expected?protocolId={proto}&modelId={model_id}")
        sample = exp.get("expected", {}).get("sampleRawFrame")
        if not sample:
            print(f"      FAIL {proto}: no expected sample returned")
            all_ok = False
            continue
        _, cmp_res = http_json(
            f"{base}/api/debug/compare",
            method="POST",
            payload={"protocolId": proto, "modelId": model_id, "frame": sample},
        )
        ok = bool(cmp_res.get("ok"))
        summary = cmp_res.get("summary", {})
        tag = "PASS" if ok else "FAIL"
        print(f"      {tag} {proto:18s} ({model_id}) — OK:{summary.get('passed', 0)} MISMATCH:{summary.get('mismatches', 0)}")
        if not ok:
            all_ok = False
    return all_ok


def append_qa_csv(row: dict) -> None:
    write_header = not QA_LOG_CSV.exists()
    fieldnames = [
        "timestamp", "serial", "mac", "variant", "host", "status",
        "littlefs", "nvs", "wifi_ap", "usb_host", "lb_2400", "lb_9600", "lb_19200", "free_heap",
    ]
    with QA_LOG_CSV.open("a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames)
        if write_header:
            w.writeheader()
        w.writerow(row)


def main() -> int:
    ap = argparse.ArgumentParser(description="Sunny Side Up Factory Flash & Hardware Loopback QA Tester")
    ap.add_argument("--port", default="/dev/ttyACM0", help="Serial upload port for PlatformIO flash")
    ap.add_argument("--host", default="192.168.4.1", help="ESP32 IP/host after boot (default 192.168.4.1 AP)")
    ap.add_argument("--variant", choices=["usb_otg", "rs485", "rs232_vedirect"], default="rs485", help="Hardware SKU variant")
    ap.add_argument("--serial", default="", help="Optional unit serial number for qa_log.csv")
    ap.add_argument("--skip-flash", action="store_true", help="Skip PlatformIO upload (test already-flashed board)")
    ap.add_argument("--no-loopback", action="store_true", help="Skip UART2 TX<->RX loopback test (safe for live installed units)")
    ap.add_argument("--require-usb", action="store_true", help="Fail if USB-OTG CH340 test dongle is not attached")
    ap.add_argument("--server", default="", help="Optional Sunny Side Up server URL to also verify all 6 protocol parsers")
    args = ap.parse_args()

    try:
        if not args.skip_flash:
            flash_board(args.port)
        else:
            print("[1/4] Skipping flash (--skip-flash).")

        run_lb = not args.no_loopback
        print(f"[2/4] Running ESP32-S3 hardware self-test on {args.host} (loopback={'ON' if run_lb else 'OFF'})...")
        code, report = wait_for_selftest(args.host, run_loopback=run_lb)
        checks = report.get("checks", {})
        lb = checks.get("uartLoopback", {}) if run_lb else {}

        print(f"      MAC: {report.get('mac')} | STA IP: {report.get('staIp')} | AP IP: {report.get('apIp')}")
        print(f"      LittleFS: {'PASS' if checks.get('littlefs') else 'FAIL'} | NVS: {'PASS' if checks.get('nvs') else 'FAIL'} | Wi-Fi AP: {'PASS' if checks.get('wifiAp') else 'FAIL'} | USB-OTG Host: {'PASS' if checks.get('usbHostInit') else 'FAIL'}")
        if run_lb:
            print(f"      UART2 Loopback — 2400: {'PASS' if lb.get('2400') else 'FAIL'} | 9600: {'PASS' if lb.get('9600') else 'FAIL'} | 19200: {'PASS' if lb.get('19200') else 'FAIL'}")
        if args.require_usb:
            print(f"      USB-OTG CH340 Ready: {'PASS' if report.get('usbReady') else 'FAIL'}")

        hw_ok = bool(report.get("ok")) and (not args.require_usb or bool(report.get("usbReady")))

        proto_ok = True
        if args.server:
            proto_ok = verify_server_protocols(args.server)
        else:
            print("[3/4] Skipping server protocol verification (pass --server http://127.0.0.1:3100 to enable).")

        overall_ok = hw_ok and proto_ok
        status_str = "PASS" if overall_ok else "FAIL"
        serial_id = args.serial or f"SSU-{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}"

        append_qa_csv({
            "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "serial": serial_id,
            "mac": report.get("mac", ""),
            "variant": args.variant,
            "host": args.host,
            "status": status_str,
            "littlefs": checks.get("littlefs", False),
            "nvs": checks.get("nvs", False),
            "wifi_ap": checks.get("wifiAp", False),
            "usb_host": checks.get("usbHostInit", False),
            "lb_2400": lb.get("2400", "SKIP"),
            "lb_9600": lb.get("9600", "SKIP"),
            "lb_19200": lb.get("19200", "SKIP"),
            "free_heap": report.get("freeHeap", 0),
        })
        print(f"[4/4] Logged QA record ({serial_id}) -> {QA_LOG_CSV}")
        print(f"\n=== FACTORY QA RESULT: {status_str} (HTTP {code}) ===")
        return 0 if overall_ok else 1

    except Exception as exc:
        print(f"\n[ERROR] Factory QA failed: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
