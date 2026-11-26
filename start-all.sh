#!/usr/bin/env bash
set -euo pipefail

# Cito's Sunny Side Up + Helios Grid — All-in-One Control Script
# Usage:
#   ./start-all.sh [start|stop|restart|status] [--usb]
#
# By default, 'start' launches Sunny Side Up (:3100), Helios WS Bridge (:8766),
# and Helios Grid (:3000) — ideal when your ESP32-S3 is streaming wirelessly.
# Pass --usb if you are plugged directly into the laptop's USB port instead.

CMD="${1:-start}"
USE_USB=false
for arg in "$@"; do
  [[ "$arg" == "--usb" ]] && USE_USB=true
done

CORE_SERVICES=(
  "cito-sunny-side-up.service"
  "helios-ws-bridge.service"
  "helios-grid.service"
)
USB_SERVICE="powmr-usb-bridge.service"

print_status() {
  echo "============================================================"
  echo "  CITO'S SUNNY SIDE UP + HELIOS GRID — SERVICE STATUS"
  echo "============================================================"
  for svc in "${CORE_SERVICES[@]}" "$USB_SERVICE"; do
    state="$(systemctl --user is-active "$svc" 2>/dev/null || true)"
    printf "  %-30s : %s\n" "$svc" "${state:-inactive}"
  done
  echo "------------------------------------------------------------"
  echo "  Sunny Side Up UI  : http://127.0.0.1:3100"
  echo "  Helios Grid UI    : http://127.0.0.1:3000"
  echo "  Telemetry Feed    : http://127.0.0.1:3101/api/telemetry"
  echo "============================================================"
}

case "$CMD" in
  start)
    echo "[+] Starting Sunny Side Up & Helios Grid..."
    systemctl --user start "${CORE_SERVICES[@]}"
    if $USE_USB; then
      echo "[+] Starting local USB bridge ($USB_SERVICE)..."
      systemctl --user start "$USB_SERVICE"
    else
      echo "[i] Wireless ESP32-S3 mode (pass --usb to also start $USB_SERVICE)"
    fi
    sleep 2
    print_status
    ;;
  stop)
    echo "[-] Stopping all services..."
    systemctl --user stop "$USB_SERVICE" "${CORE_SERVICES[@]}" 2>/dev/null || true
    print_status
    ;;
  restart)
    echo "[~] Restarting Sunny Side Up & Helios Grid..."
    systemctl --user restart "${CORE_SERVICES[@]}"
    if $USE_USB || systemctl --user is-active --quiet "$USB_SERVICE"; then
      systemctl --user restart "$USB_SERVICE"
    fi
    sleep 2
    print_status
    ;;
  status)
    print_status
    ;;
  *)
    echo "Usage: $0 [start|stop|restart|status] [--usb]"
    exit 1
    ;;
esac
