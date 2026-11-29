# ☀️ Sunny Side Up

A self-hosted solar inverter monitor with AI-powered diagnostics, direct USB cable telemetry, and multi-tier IoT integration.

Track your PV array output, conversion efficiency, and battery state-of-charge from a local or cloud-synced dashboard. Server-side storage keeps telemetry private on your network, the direct browser **Web Serial link** lets you plug your laptop straight into your inverter via a standard USB printer cable, and the bundled Gemini analyzer turns telemetry logs into plain-English diagnostic and optimization reports.

![Sunny Side Up Live Dashboard Demo](docs/sunny-side-up-demo.gif)

---

## ⚡ What Sunny Side Up Does Today

- 🔌 **Direct USB Printer Cable Connection (Web Serial API)** — Plug a standard USB Type-A to Type-B printer cable from your laptop into your hybrid inverter (e.g. PowMr 24VDC 3000W, 80A MPPT, 120VAC). Click **"USB DIRECT LINK"** in Chrome, Edge, or Brave to stream and parse raw Modbus RTU / QPIGS frames directly into the dashboard with **zero drivers, external transceivers, or server processes needed**.
- 📊 **Real-Time DC/AC Telemetry Ingestion** — Solar DC volts, amps, watts, inverter AC volts, amps, watts, conversion efficiency %, thermal dissipation loss (W), panel temperature, grid frequency (60Hz), and 24V/48V battery State-of-Charge (SoC).
- 🤖 **Gemini AI Diagnostic Reports** — Automated expert engineering review: system topology assessment (grid-tied, hybrid, off-grid), conversion curves, battery health, thermal throttling detection, and actionable optimization steps.
- 📈 **Interactive Visual Analytics & Historical Registry** — Recharts dynamic power curve timelines, conversion efficiency gauges, loss ledgers, and printable PDF technical telemetry index reports.
- 💻 **Desktop Standalone Application & PWA** — 1-click install as a standalone desktop app with dedicated desktop icon via progressive web app (PWA) or optional Tauri native build.
- 🌐 **10 Supported Connection Topologies** — Interactive explorer documenting PowMr USB Direct, Modbus RS-485, Analog ADS1115 I2C ADC, Wi-Fi Station (STA), Wi-Fi SoftAP, MQTT, Local Poller, Cloud Firestore, JSON Backup/Restore, and Desktop Tauri.
- 🗄️ **Dual Storage Architecture** — Cloud Firestore for seamless cross-device synchronization, or local SQLite via `STORAGE_MODE=local` (`node:sqlite`) for 100% offline self-hosting.
- 🧪 **Unit Test Suite** — Fully verified pure calculation engine (`tests/metrics.test.ts`) tested with Vitest.

---

## 🔌 Hardware Connection Options

### Option 1: PowMr 24V 3000W Direct USB Cable (Simplest — 0 Transceivers!)
Connect your laptop directly to the PowMr 24V 3000W Inverter (POW-LVM3K-24V / POW-HVM3.2M-24V):
1. Plug the **USB Type-B** end of a standard USB printer cable into the inverter's bottom communication port.
2. Plug the **USB Type-A** end into your laptop.
3. Open Sunny Side Up in Google Chrome, Microsoft Edge, Opera, or Brave.
4. Click **`USB DIRECT LINK`** in the top navigation bar or inside **Scenario A2** in the hardware section.
5. Select **9600 BAUD** and click **Connect USB Cable**.
6. The app negotiates the serial stream, decodes holding registers (`0x0100`–`0x0115` or `QPIGS`), displays the live packet buffer, and streams live telemetry into the dashboard automatically.

> ⚠️ **Ground Loop Safety Note**: When connecting a laptop to an inverter whose 24V battery negative is grounded, run the laptop on its internal battery or insert an **ADuM3160 USB galvanic isolator** ($9) inline to protect the laptop's USB controller from ground potential differentials.

### Option 2: Standalone CLI Background Bridges
For headless Linux servers, Raspberry Pis, or background Windows services:
- **Python Bridge**: `python scripts/powmr_usb_bridge.py --port COM3` (or `/dev/ttyUSB0`)
  - Requirements: `pip install pyserial requests`
- **Node.js Bridge**: `node scripts/powmr_usb_bridge.mjs --port COM3`
  - Requirements: `npm install serialport`

### Option 3: ESP32 IoT Wi-Fi Gateway (Modbus RS-485 or Analog)
- **Scenario A1 (Modbus RS-485)**: ESP32 connected to MAX485 transceiver querying inverter holding registers over balanced twisted-pair wires.
- **Scenario B (Direct Analog)**: 16-bit Texas Instruments ADS1115 ADC with precision resistive voltage dividers (100kΩ / 3.3kΩ for 72V max PV), ACS758 isolated Hall current sensor, and SCT-013 AC current clamp.
- Full schematic diagrams, wiring BOMs, and Arduino C++ firmware are accessible directly in the in-app **Hardware Integration** panel and [`HARDWARE_INTEGRATION_GUIDE.md`](HARDWARE_INTEGRATION_GUIDE.md).

---

## 🚀 One-Liner Install (Recommended)

Run this single command on Linux, macOS, or WSL to automatically verify Node.js, clone/update the repo, install dependencies cleanly, configure `.env.local` (`STORAGE_MODE=local`), build & test, create a **Desktop icon** + `sunny-side-up` command, and open the dashboard at **`http://localhost:3000`**:

```bash
curl -fsSL https://raw.githubusercontent.com/pitcockchris79/Cito-s-Sunny-Side-Up/main/install.sh | bash
```

**Or if you already cloned the repository locally:**
```bash
bash install.sh
# Or via npm: npm run setup
```

Useful installer flags (append `| bash -s -- ...` for the curl one-liner):
- `--port 3000` — Custom server port (default `3000`)
- `--mode local|firebase` — Default `local` (SQLite/JSON) or `firebase` (Cloud Sync)
- `--gemini-key YOUR_KEY` — Write `GEMINI_API_KEY` into `.env.local`
- `--no-start` — Install, build, test, and create desktop shortcut without launching immediately

---

## 🛠️ Manual Development Setup

```bash
# Clone the repository
git clone https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up.git
cd Cito-s-Sunny-Side-Up

# Install dependencies
npm install

# Configure environment (.env.local is loaded automatically)
cp .env.example .env.local

# Run automated unit tests
npm test

# Start the dev server on http://localhost:3000
npm run dev
```

---

## ⚙️ Configuration Reference

Settings are loaded automatically from **`.env.local`** (highest priority) or `.env` (see `.env.example`):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | *(unset)* | Google Gemini API key for automated AI diagnostic performance reports. |
| `STORAGE_MODE` | `local` *(via installer)* / `firebase` | `local` for SQLite (`node:sqlite` + JSON fallback) or `firebase` for Firestore cloud sync. |
| `SQLITE_PATH` | `./data/sunny.db` | File path for SQLite database when `STORAGE_MODE=local`. |
| `API_TOKEN` | *(unset)* | Optional Bearer token for `/api/*` authentication on LAN (configurable in UI Config panel). |
| `PORT` | `3000` | Port for the Express server + Vite middleware. |
| `HOST` | `0.0.0.0` (`127.0.0.1` via installer) | Bind interface address (`127.0.0.1` loopback or `0.0.0.0` LAN). |
| `POLLER_ENABLED` | `false` | Set to `true` to activate the server-side inverter poller. |
| `POLLER_SOURCE` | `dummy` | Background poller source: `dummy` (synthetic curve) or `http` (ESP32 JSON endpoint). |
| `POLLER_URL` | *(unset)* | Upstream URL for HTTP poller (e.g. `http://192.168.1.150/api/telemetry`). |
| `POLLER_INTERVAL_MS`| `10000` | Polling cadence in milliseconds. |
| `POLLER_SYSTEM_MODE`| `hybrid` | System topology tag (`grid-tied`, `hybrid`, `off-grid`). |

---

## 📡 API Surface

### Public Endpoints
- `GET  /api/bootstrap` — Storage mode detection (`{ mode: 'firebase' | 'local', apiBase: '' }`).
- `GET  /api/seed-logs` — Generates a realistic 48-hour solar diurnal telemetry dataset for instant testing.
- `GET  /api/poller/status` — Current status of background poller daemon.

### Telemetry & Ingestion Endpoints
- `GET    /api/logs` — Retrieve telemetry logs (supports `?limit=N` for local SQLite mode).
- `POST   /api/logs` — Ingest telemetry records from USB bridge, ESP32, or poller (`{ logs: [LogEntry] }`).
- `DELETE /api/logs/:id` — Delete a specific telemetry record.
- `DELETE /api/logs` — Clear all telemetry logs.
- `POST   /api/analyze-performance` — Run Gemini AI solar engineering diagnostic on telemetry records.

---

## 🖥️ Desktop Installation

### Progressive Web App (PWA)
1. Open the application in Google Chrome, Microsoft Edge, or Safari.
2. Click **`INSTALL APP`** in the top navigation bar (or the browser install icon in the address bar).
3. Sunny Side Up installs with a dedicated high-resolution solar desktop icon and launches in an isolated, frameless window.

### Tauri Desktop Build (Optional Native Binary)
To compile a native Windows (`.exe`/`.msi`), macOS (`.dmg`), or Linux (`.AppImage`/`.deb`) desktop binary:
```bash
npm run tauri build
```

---

## 🛠️ Tech Stack

- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS, Recharts, Lucide Icons, jsPDF, Vite PWA
- **Web Serial**: W3C Web Serial API (`navigator.serial`) with Modbus RTU & QPIGS binary parsers
- **Backend**: Node.js 22, Express, `node:sqlite` (native zero-dependency SQLite)
- **AI Diagnostics**: Google Gemini Flash via `@google/genai` TypeScript SDK
- **Test Suite**: Vitest (`npm test`)

---

## 📄 License

Distributed under the MIT License. See [LICENSE](LICENSE) for details.
