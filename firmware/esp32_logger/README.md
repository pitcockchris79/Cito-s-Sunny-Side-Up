# Sunny Side Up — ESP32-S3 Firmware

## Overview

This is the embedded telemetry logger firmware for the **Sunny Side Up** solar monitoring system. It runs on the **ESP32-S3-DevKitC-1** (N32R8 / N16R8 / N8R8 variants) and reports AC/DC electrical metrics plus temperature to a local Express backend via HTTP POST.

---

## Hardware Wiring (ESP32-S3 DevKitC-1)

```
  ┌──────────────────────┐
  │   ESP32-S3 DevKit    │
  │                      │
  │  GPIO4  ─────────────┼─── ZMPT101B OUT  (AC Voltage, ADC1_CH0)
  │  GPIO5  ───[33Ω]─────┼─── SCT-013 MID  (AC Current,  ADC1_CH1)
  │  GPIO6  ─────────────┼─── DC Divider  (DC Bus V,     ADC1_CH2)
  │  GPIO7  ─────────────┼─── DS18B20 DQ  (Temperature,  1-Wire)
  │  GPIO8  ─────────────┼─── BME280 SDA  (I2C, optional)
  │  GPIO9  ─────────────┼─── BME280 SCL  (I2C, optional)
  │  GPIO48 ─────────────┼─── WS2812B DI  (Status LED, 1 pixel)
  │  3V3    ─────────────┼─── ZMPT101B VCC
  │  3V3    ─────────────┼─── DS18B20  VCC (+ 4.7kΩ pull-up to DQ)
  │  3V3    ─────────────┼─── BME280   VCC
  │  GND    ──────────────┼─── All GND references
  │  5V     ──────────────┼─── ACS712 VCC (if using ACS712)
  └──────────────────────┘
```

### Full wiring checklist

| Signal | ESP32 GPIO |目的地 | Notes |
|--------|-----------|-------|-------|
| AC Voltage | GPIO4 | ZMPT101B OUT | ADC1_CH0 |
| AC Current | GPIO5 | SCT-013 jack (via 33Ω burden) OR ACS712 OUT | ADC1_CH1 |
| DC Bus V | GPIO6 | 100k/10k divider midpoint | ADC1_CH2, max ~36V |
| DS18B20 | GPIO7 | DS18B20 DQ | 1-Wire; 4.7kΩ pull-up to 3.3V |
| BME280 SDA | GPIO8 | BME280 SDA | I2C (optional) |
| BME280 SCL | GPIO9 | BME280 SCL | I2C (optional) |
| WS2812B | GPIO48 | WS2812B DI | 1 pixel; 3.3V signal |
| 3.3V | — | ZMPT101B, DS18B20, BME280 | |
| 5V | — | ACS712 VCC (if using) | |
| GND | — | All grounds | |

---

## Build & Flash

### Prerequisites

```bash
# Install PlatformIO (Python 3.10+ required)
pip install --break-system-packages platformio

# Clone this repo
git clone https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up.git
cd "Cito's Sunny Side Up/firmware/esp32_logger"

# Create secrets.h from the template
cp src/secrets.h.template src/secrets.h
# edit src/secrets.h with your Wi-Fi SSID, password, backend host, and ingest token
```

### Build variants

| Command | Board | PSRAM | Notes |
|---------|-------|-------|-------|
| `pio run` (default) | N32R8 | OPI 8MB | OTA enabled |
| `pio run -e n16r8` | N16R8 | QIO 4MB | — |
| `pio run -e n8r8` | N8R8 | none | — |
| `pio run -e native` | native | — | Unity unit tests |

### Flash over USB

```bash
pio run -t upload
```

### Flash over OTA (default build only)

```bash
pio run -e default -DUSE_ARDUINOOTA -t upload --upload-port <device_ip>
```

### Serial monitor

```bash
pio device monitor
```

---

## Captive Portal Flow (AP Fallback)

If the ESP32 cannot connect to the configured Wi-Fi network after several retries:

1. It starts an Access Point named `Sunny-Setup-<chipid>` (e.g. `Sunny-Setup-A4CF12`)
2. Default AP password: `solar1234`
3. Connect to the AP and open a browser — a captive portal should detect the new network.
4. Through the portal (or via serial at 115200 baud), reconfigure the Wi-Fi credentials stored in NVS.
5. The device reboots and reconnects in STA mode.

---

## Mode Selection

Edit `src/config.h` and set `SSU_MODE` to one of:

```cpp
#define SSU_MODE MODE_DC_BUS          // Hybrid / SMHA-4KW-U (default)
#define SSU_MODE MODE_GRID_TIE        // Grid-tie inverter
#define SSU_MODE MODE_OFFGRID_INVERTER // Off-grid inverter
#define SSU_MODE MODE_THREE_PHASE     // Three-phase grid-tie (3× CT clamps)
```

---

## Sensor Calibration

See **`include/README.md`** for full calibration mathematics including:

- **ZMPT101B** — AC voltage scaling factor calibration against a known reference
- **SCT-013-030** — burden resistor and CT ratio math
- **ACS712-30A** — hall-effect sensor sensitivity
- **Resistor divider** — DC voltage divider ratio for different max voltages
- **DS18B20 / BME280** — no user calibration needed

---

## Telemetry Endpoints

The backend must implement these POST endpoints:

### `POST /api/telemetry` — JSON

```json
{
  "ts": 1700000000000,
  "uptime_s": 3600,
  "mode": "MODE_DC_BUS",
  "ac_v": 121.4,
  "ac_i": 8.21,
  "ac_w": 996.7,
  "dc_v": 48.1,
  "dc_w": 0.0,
  "eff": 0.0,
  "wh": 4.2,
  "temp_c": 45.2,
  "hum_rh": 65.3,
  "pres_hpa": 1013.25,
  "heap": 123456,
  "rssi": -67
}
```

### `POST /api/telemetry/cbor` — CBOR

Same data, CBOR-encoded (binary). The ESP32 automatically falls back to JSON if the server returns `415 Unsupported Media Type`.

---

## OTA (Over-The-Air Updates)

OTA is **disabled by default** (security). To enable:

Add to your `platformio.ini` build_flags for the target env:
```
build_flags =
    ${env.build_flags}
    -DUSE_ARDUINOOTA
```

Then flash:
```bash
pio run -e default -t upload --upload-port 192.168.1.50
```

---

## Unit Tests

```bash
pio test -e native
```

Tests cover:
- Power calculation with NaN/Infinity guard
- Energy accumulator over N samples
- JSON serialization (golden fixture)
- CBOR encoding (golden fixture)
- mDNS hostname generation
- Backoff schedule (deterministic)

---

## Security Notes

- `src/secrets.h` is **gitignored**. Never commit real Wi-Fi passwords or backend tokens.
- Use `src/secrets.h.template` as the committed placeholder.
- HTTPS is not currently supported; operate behind a NAT or WireGuard/Tailscale tunnel.
- OTA password should be set explicitly in production via `ArduinoOTA.setPasswordHash()`.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| `AC voltage reads 0` | ZMPT101B not powered or wrong GPIO | Check 3.3V; verify GPIO4 connection |
| `Current reads 0 or noise` | CT not clamped on single wire | Must clamp on one hot leg, not a Romex cable |
| `Deep-sleep never wakes` | `esp_deep_sleep_start()` called incorrectly | Check `deep_sleep_enter()` |
| `POST always fails 415` | Backend doesn't implement CBOR | Disable CBOR: set `g_cbor_supported = false` in `main.cpp` |
| `Heap keeps dropping` | String/JsonDocument leak | Ensure no repeated `String` allocations in loop |
| `Brown-out resets repeatedly` | Insufficient 3.3V supply | Use a heavier PSU; check USB cable quality |
