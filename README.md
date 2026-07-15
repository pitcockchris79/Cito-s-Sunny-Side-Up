# ☀️ Sunny Side Up — Local-First Solar Inverter Logger

> A self-hosted solar inverter dashboard + telemetry logger. One Raspberry Pi or mini-PC. No cloud. No subscription. Your data stays on your box.

Originally built in [Google AI Studio](https://ai.studio/apps/d70e38d4-0e5a-4a5f-b263-3badae5b6cde) (June 2026); v2 was a full ground-up rewrite in July 2026 that drops Firebase + cloud sync entirely and adds an ESP32-S3 data-acquisition path.

---

## What's in this repo

```
.
├── backend/                    Node 22 + Express + SQLite + SSE API
│   ├── src/                    TypeScript source
│   ├── drivers/easun_smha/     Python Modbus poller + simulator (EASUN SMHA-4KW-U)
│   ├── test/                   Node test runner (11/11 pass)
│   └── data/sunny.db           SQLite DB (created on first run)
│
├── firmware/esp32_logger/      ESP32-S3 PlatformIO firmware
│   ├── src/                    C++ source
│   ├── test/                   Unity unit tests (run on-device)
│   └── secrets.h.template      Copy to secrets.h and fill in real values
│
├── src/                        React + TypeScript dashboard
│   ├── components/             Dashboard, History, InvertersPanel, AIAnalyst, …
│   ├── lib/api.ts              REST + SSE client (JWT in localStorage)
│   └── lib/sse.ts              EventSource wrapper with reconnect
│
├── HARDWARE_INTEGRATION_GUIDE.md  Modbus RS485 register maps for 11 inverter brands
└── docs/MONETISATION.md        Turnkey installer + SaaS pricing + Tindie ESP32 kit
```

---

## Quick start (5 min)

You need: Node 22+, npm, Python 3.11+ (only if running the EASUN driver), and a way to flash an ESP32-S3 (only if you're building the firmware path).

### 1. Backend

```bash
cd backend
npm install
npm run build && npm start
```

On first run, the server generates `JWT_SECRET` + `INGEST_TOKEN` and writes them to `backend/.env.local`. Open `http://localhost:3000/setup` to create your owner password. The setup wizard writes the bcrypt hash back to `.env.local` and gives you a JWT.

### 2. Frontend

```bash
cd ..          # back to repo root
npm install
npm run dev
```

Vite dev server runs on `:5173` and proxies `/api/*` to `:3000`. Open `http://localhost:5173` and log in with the password you set in step 1.

### 3. (Optional) ESP32-S3 firmware

```bash
cd firmware/esp32_logger
cp src/secrets.h.template src/secrets.h
$EDITOR src/secrets.h       # fill in Wi-Fi + BACKEND_HOST + INGEST_TOKEN
pio run -e default -t upload
```

The ESP32 will POST telemetry every 5 s to your backend.

### 4. (Optional) EASUN SMHA-4KW-U driver

```bash
cd backend/drivers/easun_smha
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# Polls a real EASUN inverter over Modbus TCP and POSTs to /api/telemetry
python -m easun_smha.poller --host=<inverter-ip> --port=502 --unit=1
# OR run the simulator (no hardware needed) for end-to-end testing
python -m easun_smha.simulator --simulate --rate=0.5s
```

---

## Architecture

```
┌────────────────────┐                      ┌──────────────────────┐
│  ESP32-S3 (N32R8)  │  HTTP POST           │   Backend            │
│  ─────────────     │  /api/telemetry     │   (your Pi / NUC)    │
│  Sensors:          │ ───────────────────►│                       │
│   ZMPT101B (V)     │                      │   Express + zod       │
│   SCT-013  (A)     │                      │   better-sqlite3       │
│   DS18B20   (T)     │                      │   JWT + bcrypt         │
│   BME280    (T/RH) │                      │   SSE stream           │
│   WS2812    (LED)  │                      │   Gemini (optional)    │
└────────────────────┘                      │                       │
                                              │  SQLite:               │
                                              │   users                │
                                              │   inverters            │
┌────────────────────┐                      │   telemetry            │
│  EASUN SMHA-4KW-U  │  Modbus RTU over TCP │   alerts               │
│  (your inverter)   │ ───────────────────►│   ingest_log           │
│  ─────────────────  │                      │                       │
│  USB-B "Comm" port │                      └──────────┬───────────┘
│  → RS485 bridge    │                                 │
└────────────────────┘                                 │ SSE
                                                       ▼
                                              ┌──────────────────────┐
                                              │  React dashboard      │
                                              │  (your laptop/phone)  │
                                              │   Dashboard, History,  │
                                              │   AIAnalyst, …         │
                                              └──────────────────────┘
```

Everything is on your LAN. No public IP needed. Tailnet/WireGuard/Tailscale if you want remote access.

---

## Build & hardware

### Backend

The backend is Node 22 + TypeScript. The build is reproducible:

```bash
cd backend
npm ci                                # exact versions from package-lock.json
npm rebuild bcrypt better-sqlite3     # compile native bindings (npm v10+ blocks by default)
npm run typecheck                      # tsc --noEmit, must pass
npm test                              # 11/11 pass
npm run build                         # produces dist/
npm start                             # serves on :3000
```

### ESP32-S3 firmware

Three build targets via PlatformIO:

| env      | board variant      | PSRAM  | Flash partition  | OTA |
|----------|--------------------|--------|------------------|-----|
| `default`| ESP32-S3-DevKitC-1 N32R8 | 8 MB OPI | huge_app.csv | yes |
| `n16r8`  | ESP32-S3-DevKitC-1 N16R8 | 2 MB QIO | huge_app.csv | yes |
| `n8r8`   | ESP32-S3-DevKitC-1 N8R8  | none     | huge_app.csv | yes |

```bash
cd firmware/esp32_logger
pio run -e default            # compile
pio run -e default -t upload  # compile + flash over USB
pio device monitor           # serial monitor at 115200 baud
```

Build flash budget on `default` (N32R8):
- RAM: 15.5% (50,648 bytes / 327,680 bytes available)
- Flash: 30.4% (955,201 bytes / 3,145,728 bytes available)

The 86400-sample energy accumulator ring buffer (~345 KB at float32) is allocated to **PSRAM** at runtime via `heap_caps_calloc(N, sizeof(float), MALLOC_CAP_SPIRAM)`. If PSRAM isn't available, the firmware degrades gracefully to a "since-boot energy total" mode without the rolling window.

#### First-boot flow

1. Device boots. Tries Wi-Fi STA with cached creds from RTC slow memory.
2. On failure, opens AP `Sunny-Setup-<chipid>` (password `solar1234`).
3. User connects, captive portal serves a form: SSID / password / backend host / ingest token.
4. Creds saved to NVS via `Preferences`.
5. Device reboots, joins Wi-Fi, mDNS announces `sunny-logger.local`.
6. Backend reached at `BACKEND_HOST`, telemetry POST every 5 s.

#### Modes (compile-time via `src/config.h`)

| `SSU_MODE`              | Use case                                       |
|-------------------------|------------------------------------------------|
| `MODE_GRID_TIE`         | Grid-tie inverter telemetry (AC grid metrics) |
| `MODE_OFFGRID_INVERTER` | Off-grid inverter (battery → AC output)        |
| `MODE_DC_BUS`           | Hybrid / SMHA-4KW-U integration (DC bus primary, recommended for Chris's install) |
| `MODE_THREE_PHASE`      | Three-phase grid-tie (3 × SCT-013)             |

Change `SSU_MODE` in `src/config.h`, rebuild, reflash.

#### Sensor wiring summary

| Sensor | GPIO | Notes |
|--------|------|-------|
| ZMPT101B (AC V)       | 4 (ADC1_CH0) | Calibrate `ZMPT_SCALING_FACTOR` empirically |
| SCT-013-030 (AC A)    | 5 (ADC1_CH1) | 33 Ω burden; or ACS712-30A on GPIO5 via compile flag |
| DC bus divider        | 6 (ADC1_CH2) | 100k/10k divider, max 60 V |
| DS18B20 (temperature) | 7            | 4.7 kΩ pull-up required |
| WS2812B (status LED)  | 48           | 1 pixel; data on GPIO48 |
| BME280 (T/RH/P) — opt | 8 (SDA), 9 (SCL) | I²C; absent = app continues without weather |

Detailed wiring + calibration: `firmware/esp32_logger/include/README.md`.

### EASUN SMHA-4KW-U driver

The EASUN SMHA-4KW-U is a 24 V hybrid inverter. Its USB-B "Comm" port exposes RS-485. To talk to it from a Pi over LAN, you need an RS-485-to-TCP bridge (~$10 on AliExpress, search "RS485 to Ethernet"). Configure the bridge with a static IP, then:

```bash
# 1. Verify connectivity
ping <bridge-ip>
# 2. Test Modbus read
python -c "from pymodbus.client import ModbusTcpClient; c = ModbusTcpClient('<bridge-ip>', port=502); print(c.read_holding_registers(0, 4, slave=1).registers)"
```

If you get numbers back, the poller will work. **All 17 registers in `registers.py` are marked `verified=False`** because the publicly documented register map is incomplete and we never connected to a real unit during v2 development. The driver logs a warning and skips unverified registers rather than fabricating values. **Don't trust the numbers until you verify each register against your specific firmware version.**

### Frontend

```bash
npm ci
npm run build        # produces dist/
npm run dev          # vite dev server with /api/* proxied to :3000
npm run typecheck    # tsc --noEmit
```

The build produces a ~1.2 MB JS bundle. Largest contributors:
- `html2canvas` for dashboard export
- `dompurify` for safe Markdown rendering
- `firebase` — **removed** in v2; bundle reflects this

---

## Configuration

All runtime config is via environment variables. See `backend/.env.example` and `.env.example` for the full list.

| Variable              | Required | Default                  | Notes                              |
|-----------------------|----------|--------------------------|------------------------------------|
| `PORT`                | no       | `3000`                   | Backend listen port                |
| `BIND_HOST`           | no       | `0.0.0.0`                | Backend bind address               |
| `DB_FILE`             | no       | `backend/data/sunny.db`  | SQLite file                        |
| `ENV_PATH`            | no       | `backend/.env.local`     | Where secrets get persisted        |
| `NODE_ENV`            | no       | `development`            | Set to `production` for prod       |
| `JWT_SECRET`          | **yes**  | auto-generated on boot   | Persisted to `.env.local`          |
| `INGEST_TOKEN`        | **yes**  | auto-generated on boot   | Used by ESP32 / EASUN / phone       |
| `GEMINI_API_KEY`      | no       | unset → AI returns `{ok:false,error:"no_key"}` | From https://aistudio.google.com/apikey |
| `GEMINI_MODEL`        | no       | `gemini-2.0-flash`       | Auto-falls-back through 1.5-flash, 1.5-pro on 404 |
| `CORS_ORIGIN`         | no       | `*`                      | Comma-separated list of allowed origins for prod |
| `LOG_LEVEL`           | no       | `info`                   | pino level                         |

---

## API reference

All `/api/*` routes return JSON. All `/api/*` (except `/health`, `/auth/setup`, `/auth/login`, `/telemetry` POST) require `Authorization: Bearer <jwt>`.

| Method | Path                            | Auth      | Description |
|--------|---------------------------------|-----------|-------------|
| GET    | `/api/health`                   | none      | Liveness + DB status + version |
| POST   | `/api/auth/setup`               | none\*    | First-run only. Sets password, returns JWT. |
| POST   | `/api/auth/login`               | none      | 5 attempts / 5 min rate limit. Returns JWT. |
| POST   | `/api/telemetry`                | ingest    | Device-token. Single record or array. 1000 req/min. |
| GET    | `/api/telemetry?from=&to=&inverter=&limit=` | user | Default 24 h window. |
| GET    | `/api/inverters`                | user      | List sources |
| POST   | `/api/inverters`                | user      | Add source |
| DELETE | `/api/inverters/:id`            | user      | Remove source |
| GET    | `/api/stats/summary?range=24h|7d|30d` | user | Energy, peak, avg, efficiency |
| POST   | `/api/ai/analyze`               | user      | 10/hour/user rate-limit. Body `{range, question?}`. |
| GET    | `/api/stream`                   | user      | Server-Sent Events. Live telemetry. |

Error model: `{ "error": { "code": "string", "message": "string", "details": [...] } }`

### Telemetry schema

```json
{
  "ts":           "<ISO8601 UTC>",
  "inverter_id":  1,
  "solar_v":      280.5,  "solar_a":   4.2,  "solar_w":   1180.0,
  "battery_v":    26.8,   "battery_a": -8.5, "battery_w": -228.0, "battery_soc": 87,
  "inverter_w":   850.0,
  "load_w":       620.0,
  "grid_w":       230.0,
  "frequency_hz": 60.02,
  "panel_temp_c": 38.5,
  "weather":      "sunny",
  "source":       "easun_smha"
}
```

Bounds enforced by zod (out-of-range → 400): volts 0–500, amps ±200, watts ±100 kW, SoC 0–100, freq 40–80 Hz, temp −40–150 °C.

---

## Testing

```bash
# Backend
cd backend && npm test             # 11/11 pass: health → setup → login → ingest → query → SSE → AI

# ESP32 firmware — host-build smoke
cd firmware/esp32_logger
pio run -e default                   # compiles to firmware.bin
# Native Unity tests disabled (see [env:native] note in platformio.ini)

# Frontend
cd .. && npx tsc --noEmit && npx vite build    # both clean
```

End-to-end smoke (proves full stack works without hardware):

```bash
# Terminal 1: backend
cd backend && PORT=3000 npm run dev

# Terminal 2: simulator (no hardware)
cd backend/drivers/easun_smha && source .venv/bin/activate
python -m easun_smha.simulator --simulate --rate=2s

# Terminal 3: dashboard
cd .. && npm run dev
# Open http://localhost:5173, log in, see real-time telemetry.
```

---

## Security

- All keys are env-driven via `.env.local` (gitignored, 0600 perms).
- The original Firebase web API key was **leaked in git history** between 2026-06-24 and 2026-07-14. **You must rotate it at https://console.cloud.google.com → APIs & Services → Credentials → AIzaSy… → Restrict / delete.** No code change can scrub it from old clones.
- JWT_SECRET + INGEST_TOKEN auto-generate on first boot.
- Login rate-limited: 5 attempts / 5 min / IP.
- AI endpoint rate-limited: 10 calls / hour / user.
- CORS defaults to `*` — restrict in production via `CORS_ORIGIN`.
- No public GitHub publish. The repo is private as of 2026-07-14.

---

## Hardware compatibility

See `HARDWARE_INTEGRATION_GUIDE.md` for register maps covering: Victron MultiPlus-II, EASUN SMHA-4KW-U, Growatt SPF, MPP Solar, Renogy Rover, Schneider Conext, Outback FlexPower, Samlex, Go Power, Aims Power, custom analog sensors via ESP32.

The v2 driver only implements EASUN SMHA-4KW-U. Adding another brand = one new file under `backend/drivers/<brand>/` implementing the same `Poller → dict → POST` pattern.

---

## License

MIT — see `LICENSE`.

---

## Acknowledgments

- Original AI Studio build: https://ai.studio/apps/d70e38d4-0e5a-4a5f-b263-3badae5b6cde
- ArduinoJson v7 by Benoît Blanchon
- pymodbus by Gustavo Pardo
- YAMNet for ambient classification