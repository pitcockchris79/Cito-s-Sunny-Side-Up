# ☀️ Sunny Side Up — Local Edition

A self-hosted solar inverter monitor with AI-powered diagnostics. **Local-only edition**: everything runs in your browser (and an embedded Node/Express server, or the Tauri desktop bundle). No cloud account required, no telemetry leaves your network.

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-pitcockchris79-pink?logo=github)](https://github.com/sponsors/pitcockchris79)

## Support this project

If Sunny Side Up is useful to you, the most helpful thing you can do is [sponsor the maintainer on GitHub](https://github.com/sponsors/pitcockchris79). Pre-flashed hardware kits are also for sale — see [Pre-flashed kit](#pre-flashed-kit) below.

## Features

- 📊 Real-time DC/AC power monitoring (volts, amps, watts, efficiency, panel temperature)
- 🔋 Battery SoC tracking (for hybrid / off-grid setups)
- 🤖 Gemini AI diagnostic reports — efficiency analysis, anomaly detection, optimization recommendations (optional; needs `GEMINI_API_KEY`)
- 📱 Cross-platform: web app + Tauri desktop bundle (Windows / Mac / Linux)
- 🔌 ESP32-S3 hardware integration via Modbus RS485 or analog sensors
- 🛡️ **100% local-first** — your data lives in browser `localStorage`; never uploaded anywhere
- 🧾 PDF export of AI reports
- 🌓 Dark UI, Recharts visualizations

## Quick start

```bash
git clone https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up.git
cd Cito-s-Sunny-Side-Up
npm install
cp .env.example .env.local
# Edit .env.local: add GEMINI_API_KEY if you want AI analysis (optional)
npm run dev
# Open http://localhost:3000
```

That's it. No accounts, no API keys required for the dashboard itself.

## Storage

All telemetry is stored in your browser's `localStorage` under the key `solar_logger_logs`. Settings (system mode, utility rate, system capacity) are stored under `solar_logger_system_mode`, `solar_logger_utility_rate`. Use the **Export JSON** button in the UI to back up; **Import JSON** to restore.

**Limits**: `localStorage` is capped at ~5 MB per origin. For multi-year installs, use the Tauri desktop build (the bundled SQLite path is a planned enhancement — see `TODO.md`) or run the web UI in a browser with persistent profile storage.

## Hardware

See [`HARDWARE_INTEGRATION_GUIDE.md`](HARDWARE_INTEGRATION_GUIDE.md) for full BOMs, wiring diagrams, and ESP32 firmware sketches.

**Supported inverter protocols:**
- EPEver Tracer series (Modbus RTU)
- Victron SmartSolar (Modbus RTU)
- Growatt hybrid inverters (Modbus RTU)
- EASUN SMHA series (community-contributed register map — _in progress, see issue tracker_)
- Any inverter via analog sensors (CT clamps + ZMPT101B voltage module)

**Typical bill of materials:** ~$30 in parts (ESP32-S3 dev board + MAX485 RS485 transceiver + DS18B20 temp probe + DIN-rail 5V PSU).

## Pre-flashed kit

Want a turnkey setup? **Pre-flashed ESP32 + sensors + wiring guide — $199.**

- Full BOM + cost breakdown + support policy in [`docs/tindie-listing.md`](docs/tindie-listing.md)
- Tindie store: _coming soon — link will appear here when the listing is published_
- For now, ping the maintainer directly

For broader questions about pricing tiers, commercial licensing, or sponsorship, see [`docs/monetization.md`](docs/monetization.md).

## Project layout

```
.
├── src/
│   ├── components/         React UI components
│   ├── lib/                API URL helper (api.ts)
│   ├── App.tsx             Main shell
│   ├── main.tsx
│   └── types.ts            LogEntry, InverterStats, AIAnalysisReport types
├── server.ts               Express + Vite middleware + Gemini proxy
├── HARDWARE_INTEGRATION_GUIDE.md
├── metadata.json           Project metadata
└── README.md
```

## Tauri desktop bundle

```bash
npm install
npm run tauri dev      # local dev with the Tauri shell
npm run tauri build    # produce signed bundles for Win/Mac/Linux
```

The Tauri build packages the React frontend into a native shell. The embedded Node/Express server (`server.ts`) is built into the same bundle via the `build` script and started on app launch.

**Optional:** to host the backend separately (Cloud Run, Fly.io, VPS), set `VITE_API_BASE_URL` in `.env.local` before `npm run tauri build`.

## Gemini AI diagnostics (optional)

Without `GEMINI_API_KEY`, the **AI Analyst** panel shows a clear message and the rest of the app works normally.

With a key:
1. Get one at <https://aistudio.google.com/apikey> (free tier available).
2. Put it in `.env.local` as `GEMINI_API_KEY=...`.
3. Restart the dev server.

The key is only ever used server-side inside `server.ts` — it is **never** exposed to the React bundle. Do not paste it into `VITE_*` env vars.

## License

MIT — see [`LICENSE`](LICENSE).