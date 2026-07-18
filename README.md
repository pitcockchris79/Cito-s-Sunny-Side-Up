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

- ❌ **No live hardware integration** — there is no MQTT / Modbus / serial polling code path. The ESP32-S3 + RS-485 integration referenced in `HARDWARE_INTEGRATION_GUIDE.md` is *documentation*, not a working pipeline. To get data in today, either (a) use the seed button (48 h of synthetic data), (b) hand-enter readings via the Inverter form, or (c) build the polling path.
- ❌ **Self-hosted from the frontend is partial** — the server now persists logs to SQLite when `STORAGE_MODE=local`, but `App.tsx` still talks directly to Firestore for read/write. The dataLayer refactor that routes the frontend through the server's `/api/logs` endpoints is the next step (tracked as a TODO in this repo). Until then, "self-hosted" means: your server serves the bundled UI on `localhost:3000` and the dashboard renders against Firestore.

These are honest gaps, not bugs. Both are on the roadmap.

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
# Open http://localhost:3000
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
| `PORT`            | `3000`                 | Express port.                                               |
| `VITE_API_BASE`   | *(unset)*              | Build-time override for the API base URL (Tailscale / hosted). |

**Bearer-token rule**: when `API_TOKEN` is empty, all `/api/*` requests pass through (development convenience). When set, the server binds `0.0.0.0` by default and every protected route returns `401` without a matching `Authorization: Bearer <token>` header.

## API surface

Public, no auth required:

- `GET /api/health`    — `{ ok: true, mode, ts }`
- `GET /api/bootstrap` — `{ mode, apiBase, requiresToken, version }`

Bearer-protected:

- `GET  /api/seed-logs`         — 48 h of synthetic telemetry for demos
- `POST /api/analyze-performance` — run a Gemini diagnostic on the supplied logs
- `GET  /api/logs`              — list persisted logs (`STORAGE_MODE=local` only)
- `POST /api/logs`              — body `{ logs: LogEntry[] }`; transactional upsert (`STORAGE_MODE=local` only)
- `DELETE /api/logs/:id`        — delete one log (`STORAGE_MODE=local` only)
- `DELETE /api/logs`            — clear all logs (`STORAGE_MODE=local` only)

In `STORAGE_MODE=firebase`, the four `/api/logs` routes return `501` with the message to flip the env.

## Hardware integration

The full BOM, wiring diagrams, and ESP32 firmware sketches live in [`HARDWARE_INTEGRATION_GUIDE.md`](HARDWARE_INTEGRATION_GUIDE.md). That guide is the source of truth for *how to wire the physical hardware* — but until a polling client is added to `server.ts` or a sibling directory, the data on the dashboard comes from the seed endpoint or the manual form, not from an attached inverter.

## Stack

- **Frontend:** React 19 + Vite + TypeScript + Tailwind 4 + Recharts + jsPDF
- **Backend:** Express + (Vite middleware in dev / static files in prod)
- **Storage:** Firestore (default) **or** SQLite via `node:sqlite` (no native build)
- **AI:** Google Gemini via `@google/genai`
- **Desktop:** Tauri (optional)

## License

See [LICENSE](LICENSE).
