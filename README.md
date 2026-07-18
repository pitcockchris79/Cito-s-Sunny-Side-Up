# ☀️ Sunny Side Up

A self-hosted solar inverter monitor with AI-powered diagnostics.

Track your PV array output, conversion efficiency, and battery state-of-charge from a local dashboard. Server-side storage keeps telemetry on your network; the bundled Gemini analyzer turns the logs into a plain-English health report.

## What this actually does today

- 📊 **DC/AC telemetry logging** — volts, amps, watts, efficiency, panel temperature, grid frequency, battery state-of-charge
- 🤖 **Gemini AI diagnostic reports** — efficiency analysis, anomaly detection, optimization recommendations
- 📈 **Charts + log table + PDF export** — full historical view via Recharts and jsPDF
- 🛡️ **Bearer-authenticated API** — every `/api/*` route (except `/api/health` + `/api/bootstrap`) requires an `API_TOKEN`
- 🗄️ **Two storage modes** — Firebase (current default) for cross-device sync, or local SQLite via `STORAGE_MODE=local` for self-hosting
- 📱 **Cross-platform** — web app + optional Tauri desktop bundle (Windows / Mac / Linux)

## What this does NOT do yet

- ❌ **No live Modbus / RS-485 polling client** — the ESP32-S3 + RS-485 integration referenced in `HARDWARE_INTEGRATION_GUIDE.md` is *documentation*, not a working pipeline. There **is** now a server-side HTTP poller (`server/poller.ts`, enabled with `POLLER_ENABLED=true POLLER_SOURCE=http POLLER_URL=...`) that polls an ESP32 over HTTP and persists via `/api/logs`. The right shape is: ESP32 firmware exposes a small JSON endpoint over LAN, this poller pulls it. Modbus RTU over a USB-RS485 adapter is intentionally out of scope here.
- ✅ **Self-hosted from the frontend** — done; `App.tsx` routes through the dataLayer, so `STORAGE_MODE=local` is end-to-end SQLite.

## Quick start (local self-hosted)

```bash
git clone https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up.git
cd Cito-s-Sunny-Side-Up
npm install
cp .env.example .env.local
# Edit .env.local:
#   GEMINI_API_KEY=<your Gemini key from https://aistudio.google.com/apikey>
#   STORAGE_MODE=local          # opt into server-side SQLite
#   API_TOKEN=$(openssl rand -hex 32)   # require bearer for /api/* on LAN
#   HOST=127.0.0.1              # loopback unless you set HOST above
npm run dev
# Open http://localhost:3100
```

For LAN/Tailscale exposure, set `API_TOKEN` and `HOST` (or leave it default-derive 0.0.0.0 from `API_TOKEN`). The frontend needs the same `API_TOKEN` at runtime — either as `VITE_API_TOKEN` at build time or as `localStorage.setItem('sunny_api_token', '...')` from a browser console once the page is loaded.

For Firebase mode (default), leave `STORAGE_MODE=firebase` and skip the local-database wiring; the existing Firestore path runs unchanged. The `/api/logs` endpoints will return `501` with a hint message.

## Configuration

Everything is environment-driven. Copy `.env.example` to `.env.local` and edit.

| Variable          | Default                | Purpose                                                     |
| ----------------- | ---------------------- | ----------------------------------------------------------- |
| `GEMINI_API_KEY`  | *(unset)*              | Required for `/api/analyze-performance`.                    |
| `STORAGE_MODE`    | `firebase`             | `firebase` (frontend-direct Firestore) or `local` (server SQLite). |
| `SQLITE_PATH`     | `./data/sunny.db`      | SQLite file location when `STORAGE_MODE=local`.              |
| `API_TOKEN`       | *(unset)*              | Bearer token required for all `/api/*` (except health + bootstrap). |
| `HOST`            | `127.0.0.1` / `0.0.0.0` | Bind address. Defaults to loopback when `API_TOKEN` is empty, `0.0.0.0` when set. |
| `PORT`            | `3100`                 | Express port. (Avoids 3000, which Open WebUI and many Node tools use.) |
| `VITE_API_BASE`   | *(unset)*              | Build-time override for the API base URL (Tailscale / hosted). |
| `POLLER_ENABLED`  | `false`                | `true` to start the server-side inverter poller. |
| `POLLER_SOURCE`   | `dummy`                | `dummy` (no hardware) or `http` (poll a URL). |
| `POLLER_URL`      | *(unset)*              | URL the HTTP source polls (e.g. `http://esp32.local/inverter`). |
| `POLLER_INTERVAL_MS` | `10000`             | Polling cadence in milliseconds. |
| `POLLER_SYSTEM_MODE` | `hybrid`              | System mode tagged onto dummy readings. |

**Bearer-token rule**: when `API_TOKEN` is empty, all `/api/*` requests pass through (development convenience). When set, the server binds `0.0.0.0` by default and every protected route returns `401` without a matching `Authorization: Bearer <token>` header.

## API surface

Public, no auth required:

- `GET /api/health`    — `{ ok: true, mode, ts }`
- `GET /api/bootstrap` — `{ mode, apiBase, requiresToken, version }`
- `GET /api/poller/status` — `{ enabled, running, source, lastReadingAt, lastError, tickCount }` (always public for visibility)

Bearer-protected:

- `POST /api/poller/tick`     — force one poller fetch + persist (useful for testing)
- `GET  /api/seed-logs`         — 48 h of synthetic telemetry for demos
- `POST /api/analyze-performance` — run a Gemini diagnostic on the supplied logs
- `GET  /api/logs`              — list persisted logs (`STORAGE_MODE=local` only)
- `POST /api/logs`              — body `{ logs: LogEntry[] }`; transactional upsert (`STORAGE_MODE=local` only)
- `DELETE /api/logs/:id`        — delete one log (`STORAGE_MODE=local` only)
- `DELETE /api/logs`            — clear all logs (`STORAGE_MODE=local` only)

In `STORAGE_MODE=firebase`, the four `/api/logs` routes return `501` with the message to flip the env.

## Hardware integration

The full BOM, wiring diagrams, and ESP32 firmware sketches live in [`HARDWARE_INTEGRATION_GUIDE.md`](HARDWARE_INTEGRATION_GUIDE.md).

**Server-side HTTP poller** (`server/poller.ts`) is the simplest path to live data:

1. Flash the ESP32 with firmware that exposes a JSON endpoint like `http://esp32.local/inverter` returning partial LogEntry fields (`solarVolts`, `solarAmps`, etc.).
2. On the server, set `POLLER_ENABLED=true POLLER_SOURCE=http POLLER_URL=http://esp32.local/inverter POLLER_INTERVAL_MS=10000` and restart.
3. The poller fetches every N ms, persists via `/api/logs`. The dashboard updates from SQLite on its next refresh.

See `server/poller.ts` for the source interface; `DummyInverterSource` is the no-hardware reference impl.

**Modbus RTU over a USB-RS485 adapter** is intentionally not implemented — it's the wrong place to do it on a server. The recommended architecture is: ESP32 <-> inverter (Modbus RTU), ESP32 <-> LAN (HTTP JSON), Sunny Side Up poller <-> ESP32 (HTTP).

## Stack

- **Frontend:** React 19 + Vite + TypeScript + Tailwind 4 + Recharts + jsPDF
- **Backend:** Express + (Vite middleware in dev / static files in prod)
- **Storage:** Firestore (default) **or** SQLite via `node:sqlite` (no native build)
- **AI:** Google Gemini via `@google/genai`
- **Desktop:** Tauri (optional). To build it against your self-hosted server (not the cloud default):

  ```bash
  # Tailscale/MagicDNS host or LAN IP of the box running server.ts
  export TAILNET_BASE=kalikrazy1-1.tailXXXXXX.ts.net   # or e.g. 192.168.1.136
  npm run tauri:build:local   # or tauri:dev:local
  ```

  The script sets `VITE_API_BASE=http://${TAILNET_BASE}:3100` at build time so the Tauri shell hits your backend instead of the Cloud Run fallback. Default fallback IP is `100.83.120.53` (current Tailscale IP of this host).

## License

See [LICENSE](LICENSE).
