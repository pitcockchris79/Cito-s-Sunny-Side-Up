# Sunny Side Up — Local Edition TODO

The current local-edition stores telemetry in browser `localStorage`. This
is fine for hundreds-to-low-thousands of logs, but `localStorage` is
hard-capped at ~5 MB per origin. The following enhancements are queued.

## Storage upgrades

- [ ] **SQLite via Tauri** — when shipping as a desktop bundle, use Tauri's
      Rust-side SQLite plugin (`tauri-plugin-sql` or `rusqlite`) for unbounded
      local storage. Web build keeps `localStorage` as fallback.
- [ ] **IndexedDB upgrade for the web build** — swap the JSON-blob in
      `localStorage` for an IDB store keyed by log id. No quota issues,
      supports indexes for fast range queries, plays nicer with structured
      cloning.
- [ ] **Export/import format** — currently a single JSON blob. Upgrade to
      NDJSON or SQLite file so partial restores are possible.

## Hardware / firmware

- [ ] **EASUN SMHA Modbus register map** — see issue tracker; PRs welcome.
      This is the highest-value hardware addition because the SMHA line is
      what most budget off-grid users (per the issue tracker) actually own.
- [ ] **Live serial poller** — a `src-tauri/src/` Rust thread that opens the
      serial port, runs the Modbus poller, and pushes logs into the frontend
      via Tauri events. Currently the frontend only generates *simulated*
      telemetry in the auto-refresh mode.
- [ ] **Pre-flashed ESP32 firmware repo** — separate repo with
      `platformio.ini`, `src/main.cpp`, the Modbus register address table,
      and a flash-and-go guide for the $199 kit.

## Money / distribution

- [ ] **Tindie listing** — `docs/tindie-listing.md` was claimed by README but
      never existed. Real listing draft needed (BOM cost breakdown, photos,
      wiring diagram, support policy, shipping weight).
- [ ] **Gumroad $29 desktop bundle** — paid download of pre-built
      Windows/Mac/Linux Tauri installers. Use Tauri's `tauri build` with
      signing keys; sell through Gumroad for the simplest tax/payout story.
- [ ] **Patreon / GitHub Sponsors tier "early access"** — multi-site fleet
      view (one dashboard, N inverters). Currently single-site only.
- [ ] **AI report templates** — the current Gemini prompt asks for free-form
      Markdown. A template marketplace (sell curated prompts for specific
      inverter brands / use cases) is the obvious paid tier.

## Testing

- [ ] **`npm run verify:no-firebase`** is wired up; run it in CI.
- [ ] **End-to-end test** — `playwright` or `vitest` browser-mode that
      clicks "Seed Sample Data", verifies charts render, clicks "AI
      Analysis", stubs Gemini response, verifies Markdown appears.

## Known issues

- Tauri build uses default `tauri.conf.json` `csp: null`. Tighten this
  before any public release. CSP currently trusts everything because the
  original AI Studio template needed Gemini image URLs.
- `server.ts` `app.listen(PORT, "0.0.0.0", ...)` binds all interfaces —
  fine for desktop / LAN deploy but unsafe if accidentally exposed to the
  internet. Document or add an `BIND_HOST` env var.