# Changelog

All notable changes to **Sunny Side Up** are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Project adheres to [Semantic Versioning](https://semver.org/).

## [0.2.0-local-edition] — 2026-07-13

### Removed (Firebase edition)
- **Firebase Auth** — Google sign-in and anonymous sign-in. The whole
  `src/lib/firebase.ts` adapter is gone. The `CLOUD SYNC` / `GUEST` /
  `DISCONNECT` buttons in the header are replaced by a single `● Local Mode`
  indicator.
- **Firestore** — all per-user document reads/writes (logs, settings
  migration, batch deletes). Telemetry now lives in browser `localStorage`
  under `solar_logger_logs`.
- **`firebase` dependency** — removed from `package.json` (saves ~3 MB of
  transitive deps in `node_modules`).
- **`firebase-applet-config.json`**, **`firebase-blueprint.json`**,
  **`firestore.rules`** — deleted (AI-Studio scaffolding from the original
  fork).
- **Hardcoded AI-Studio project IDs** — removed. None of the
  `gen-lang-client-*` / `ais-pre-*.run.app` references leak through any
  code path now.
- **`Auth Error Banner`** — the UI panel that surfaced Firebase auth
  failures is gone; replaced by a clear `● Local Mode` badge.

### Changed
- Tauri bundle identifier `com.tauri.dev` → `com.pitcockchris79.sunnysideup`
  (placeholder is no longer valid for App Store / Microsoft Store
  submissions).
- Tauri window title `"citos sunny side up"` → `"Sunny Side Up — Solar Monitor"`,
  default size 1280×800 (was 800×600).
- `package.json` `name` `"react-example"` → `"sunny-side-up"`, version
  bumped, added keywords + license + description.
- README rewritten: no more false claims about `docs/tindie-listing.md` or
  `docs/easun-smha-modbus.md` (those files never existed). The $199
  pre-flashed kit is now honestly labeled "coming soon — Tindie listing
  in progress" instead of pointing at a missing doc.
- `.env.example` shrunk: only `GEMINI_API_KEY`, `PORT`, and the optional
  `VITE_API_BASE_URL` remain.

### Added
- **`scripts/verify-no-firebase.mjs`** — fails the build if any of the
  Firebase / Firestore APIs leak back into the source. Wired up as
  `npm run verify:no-firebase`.
- **MIT LICENSE** confirmed; no source modifications.
- `metadata.json` now declares `edition: "local-only"`,
  `storage: "localStorage (browser)"`, `auth: "none"`.

### Security & privacy impact
- **Before**: anyone running this app would try to connect to a Firebase
  project owned by the original developer (`gen-lang-client-0278710933`),
  leaking every user's Google identity / anonymous token to that project
  on every page load.
- **After**: zero outbound auth or telemetry calls. The only network
  traffic is to your own dev server (`localhost:3000` in dev, or your own
  deployed `VITE_API_BASE_URL` in production).

## [0.1.0] — 2026-07-13

Initial commit, forked from Google AI Studio template. Worked when run
inside the original AI Studio session; did not work for anyone else.
See the upgrade notes above for what was removed.