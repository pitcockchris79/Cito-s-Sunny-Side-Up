# ☀️ Sunny Side Up

A self-hosted solar inverter monitor with AI-powered diagnostics.

Track your PV array output, conversion efficiency, and battery state-of-charge from a local dashboard. No cloud required, no telemetry leaves your network unless you want it to.

## Features

- 📊 Real-time DC/AC power monitoring (volts, amps, watts, efficiency, panel temperature)
- 🔋 Battery SoC tracking (for hybrid / off-grid setups)
- 🤖 Gemini AI diagnostic reports — efficiency analysis, anomaly detection, optimization recommendations
- 📱 Cross-platform: web app + Tauri desktop bundle (Windows / Mac / Linux)
- 🔌 ESP32-S3 hardware integration via Modbus RS485 or analog sensors
- 🛡️ **Self-hosted mode** — your data stays in your network
- ☁️ Optional Firebase mode — cross-device sync if you want it

## Quick start (local mode — recommended)

```bash
git clone https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up.git
cd Cito-s-Sunny-Side-Up
npm install
cp .env.example .env.local
# Edit .env.local: set STORAGE_MODE=local, add your GEMINI_API_KEY
npm run dev
# Open http://localhost:3000
```

Storage mode is selected via `STORAGE_MODE` in `.env.local`:
- `STORAGE_MODE=local` — SQLite at `./data/sunny.db`, single-user, no cloud
- `STORAGE_MODE=firebase` — original Firebase auth + Firestore (cross-device)

## Hardware

See [`HARDWARE_INTEGRATION_GUIDE.md`](HARDWARE_INTEGRATION_GUIDE.md) for full BOMs, wiring diagrams, and ESP32 firmware sketches.

**Supported inverter protocols:**
- EPEver Tracer series (Modbus RTU)
- Victron SmartSolar (Modbus RTU)
- Growatt hybrid inverters (Modbus RTU)
- EASUN SMHA series (community-contributed register map — see `docs/easun-smha-modbus.md`)
- Any inverter via analog sensors (CT clamps + ZMPT101B voltage module)

**Typical bill of materials:** ~$30 in parts (ESP32-S3 dev board + MAX485 RS485 transceiver + DS18B20 temp probe + DIN-rail 5V PSU).

## Pre-flashed kit

Want a turnkey setup? Pre-flashed ESP32 + sensors + wiring guide for $199. See [`docs/tindie-listing.md`](docs/tindie-listing.md) or ping the maintainer.

## Project layout

```
.
├── src/
│   ├── components/         React UI components
│   ├── lib/                Storage + API adapters
│   ├── App.tsx             Main shell
│   └── main.tsx
├── server.ts               Express + Vite middleware + Gemini proxy
├── HARDWARE_INTEGRATION_GUIDE.md
├── firebase-blueprint.json  Firebase data model (legacy)
└── firestore.rules          Firebase security rules (legacy)
```

## License

MIT — see [`LICENSE`](LICENSE).