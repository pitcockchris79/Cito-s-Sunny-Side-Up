# ☀️ Sunny Side Up — First-Time Setup Guide (Pre-flashed ESP32-S3 + Linux Desktop App)

You have: a **pre-flashed ESP32-S3 bridge** in the box and a **Linux PC/laptop** that will run the desktop app.
Goal: live inverter telemetry on your dashboard in ~15 minutes.

```text
 Inverter ──USB-B printer cable──▶ ESP32-S3 (USB-OTG host) ──Wi-Fi──▶ Linux PC running Sunny Side Up
 (PowMr / SRNE /                    pushes a reading every 5 s         (desktop app, dashboard + SQLite)
  Voltronic / Growatt)
```

> **Legend used below**
> ✅ = reproduced/verified in a bench simulation (clean checkout, simulated ESP32 on an isolated virtual LAN, real Tauri binary under Xvfb)
> 📖 = derived from reading the firmware/server source, **not** exercised on real hardware
> 🔧 = a bug found while writing this guide — fixed in the same commit

---

## 0. Before you start (5 min)

| Need | Why | Check |
|---|---|---|
| Linux desktop with **WebKitGTK 4.1** + GTK3 | The Tauri window | `dpkg -l libwebkit2gtk-4.1-0 libgtk-3-0` |
| **Node.js ≥ 22** (24 recommended) on the PC | The desktop app launches a bundled Node server. Older Node (18/20) still runs but silently uses a slower JSON file store instead of SQLite (`node:sqlite` needs 22.5+) | `node -v` |
| PC and ESP32 on the **same 2.4 GHz Wi-Fi/LAN** | ESP32-S3 has no 5 GHz radio. A guest/IoT network with "client isolation" will block it | Router → Wi-Fi settings |
| UDP **41337** and TCP **3100** (app) / **3000** (script install) not firewalled | Auto-discovery + data push | `sudo ufw status` |
| A **USB-C OTG adapter** (USB-C male → USB-A female) and a normal **USB printer cable (A→B)** | The inverter's USB-B port is a *device*; the ESP32 must be the *host* | — |

**Variant A (USB-OTG)** is what this guide covers. If your unit is the isolated RS-485 / RS-232 board, skip the USB bits in §4 and see `docs/HARDWARE_BOM_AND_WIRING.md` for the RJ45 pinout (never plug a patch cable into an inverter RJ45 port without checking the pinout — some pins carry +5 V/+12 V).

---

## 1. Install the desktop app (Linux)

Pick **one**:

### Option 1 — `.deb` / AppImage (the "desktop app")
```bash
sudo apt install ./"Sunny Side Up_2.2.2_amd64.deb"      # pulls in webkit2gtk + gtk3
# or
chmod +x "Sunny Side Up_2.2.2_amd64.AppImage" && ./"Sunny Side Up_2.2.2_amd64.AppImage"
```
Launch **Sunny Side Up** from the app menu. The window opens on `http://127.0.0.1:3100`; the app starts its own bundled Node server on port **3100** (data in `~/.local/share/dev.pitcockchris79.citos-sunny-side-up/`, log in `server.log` next to it).

### Option 2 — script install (browser/PWA, runs in the background)
```bash
curl -fsSL https://raw.githubusercontent.com/pitcockchris79/Cito-s-Sunny-Side-Up/main/install.sh | bash
```
Dashboard at `http://127.0.0.1:3000`. Flags: `--port N`, `--no-start`, `--local-only` (loopback only — the ESP32 **cannot** push to it), `--lan` (default, binds `0.0.0.0`).

### What can go wrong (and did)

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 🔧✅ | App window just says **"Not Found"** (server is running!) | The `.deb`/AppImage shipped only `server.cjs`, not the built UI, and the server looked for `./dist` in the *app-data* folder | Fixed: the bundle now includes the whole `dist/` and the server resolves its UI relative to itself (`STATIC_DIR` env overrides). **If you have an older 2.2.x package, rebuild/upgrade.** |
| 1b 🔧✅ | Window blank/"could not connect"; `server.log` says `Error: Cannot find module 'express'` | The packaged server was built with `--packages=external`, so it needed a `node_modules` folder that doesn't exist inside a `.deb`/AppImage (it only ever worked on the dev box, where the repo's `node_modules` was around) | Fixed: `npm run build` now produces a **self-contained** `dist/server.cjs` (Vite stays a dev-only dynamic import). Verified: runs from an empty folder with no `node_modules` |
| 2 🔧✅ | Window is blank / WebKit "could not connect" and no clue why | Launched from the app menu the PATH is minimal; nvm/Homebrew Node is invisible, and the server's stderr was thrown away | Fixed: the app now probes `/usr/bin`, `/usr/local/bin`, Homebrew, `~/.nvm`, `~/.volta`, `$SUNNY_NODE`; writes `server.log`; and shows an on-screen checklist if the server can't start |
| 3 🔧✅ | `install.sh` dies instantly with `printf: --: invalid option` | Banner line starts with `---`; happens when stdout is **not** a terminal (`… \| tee log`, CI, some remote shells) | Fixed (`printf -- …`) |
| 4 ✅ | Window shows data you didn't expect / port 3100 "already in use" | Another Sunny Side Up (e.g. a systemd service) already owns :3100; the app then just opens *that* one | `ss -ltnp \| grep 3100`; stop the other instance or accept it |
| 5 📖 | App opens but menus are white-on-white / crash with Mesa errors | WebKitGTK + Mesa DMA-BUF bug | The app already sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` and a dark GTK theme. Running the AppImage under Wayland and still seeing glitches: `GDK_BACKEND=x11 ./Sunny*.AppImage` |
| 6 📖 | Menu icon missing after `install.sh` | Desktop file marked untrusted (GNOME) | Right-click the Desktop icon → *Allow Launching* |

### First launch: the 3-step welcome wizard ✅
![First-run wizard](img/first-run-wizard.png)

1. **Account** — name, optional e-mail, **Inverter brand/protocol + model** (pick the *same* family you will choose on the ESP32 in §3; the wizard shows the transport it expects, e.g. *USB-CH340 / RS485 9600 8N1* for PowMr).
2. **Solar & Bank** — array watts, battery chemistry/voltage/Ah, utility rate.
3. **AI & Weather** — optional Gemini key and location. *Skip for now* is fine; everything is editable later in **Settings**.

The header will say **OFFLINE (NO LINK)** until the ESP32 is delivering data — that is expected at this point.

**Checkpoint ✔** — the dashboard loads, and `curl http://127.0.0.1:3100/api/health` (or `:3000`) returns OK.

---

## 2. Open the firewall and note the PC's LAN IP

```bash
ip -4 addr show | grep -E "inet 192\.168|inet 10\."      # your LAN IP, e.g. 192.168.0.101
sudo ufw allow 3100/tcp && sudo ufw allow 41337/udp      # only if ufw is active
```
Tip: reserve this IP for the PC in your router (DHCP reservation). The ESP32 auto-rediscovers a *moved* server every 15 s, but a stable IP makes debugging far easier.

---

## 3. Give the ESP32 your Wi-Fi (first boot)

A pre-flashed unit has **no home Wi-Fi credentials yet**, so it runs its own access point.

1. Power the ESP32-S3 from a **clean 5 V USB supply** using the port labelled **UART** (not the native "USB" port — that one is for the inverter).
2. On your phone/laptop join Wi-Fi **`SunnySideUp-ESP32`** — password **`sunnysideup`**.
3. Browse to **http://192.168.4.1/setup**
   - **Home Wi-Fi SSID / password** — the 2.4 GHz network the PC is on.
   - **Server URL** — leave **blank** (auto-discovery). Type `http://<PC-IP>:3100` only if discovery is blocked on your network.
   - **Inverter protocol** — pick yours: PowMr/SRNE (9600), Voltronic/Axpert (2400), EG4/LuxPower (19200), Deye/Sol-Ark (9600), Growatt (9600).
   - **Save** → the unit stores everything in flash (NVS) and reboots.
4. Reconnect your phone to your normal Wi-Fi.

### What can go wrong

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 7 🔧📖 | The `SunnySideUp-ESP32` network **vanishes ~90–120 s after power-up**, mid-typing | Firmware watchdogs started counting at boot and rebooted the board when "no Wi-Fi / no inverter / no server" — *exactly the state of a brand-new unit* | Fixed in firmware: each watchdog now arms only after that link has worked once since boot. **If your box shipped with the older firmware**, be quick (<90 s), or plug in the inverter first; after one reboot a 15-min cooldown gives you a calm window |
| 8 📖 | Can't see the SSID at all | The AP starts a few seconds after power-up; some phones hide/skip networks that have no internet | Wait ~10 s, toggle Wi-Fi, disable "auto-switch to mobile data" while you're on it |
| 9 📖 | Page won't load at 192.168.4.1 | Phone silently jumped back to mobile data / captive-portal detection | Turn off mobile data; type `http://` explicitly (not https) |
| 10 📖 | Saved, rebooted, but it never joins | Typo, 5 GHz-only SSID, WPA3-only, or MAC filtering | Re-open the setup page via the AP and re-enter; make sure the 2.4 GHz band is enabled; try WPA2 |

---

## 4. Plug in the inverter (power everything down first)

1. Inverter **USB-B** port ⟵ printer cable ⟶ **USB-A female side of the OTG adapter** ⟶ **ESP32-S3 native "USB" (OTG) port**.
2. Keep the ESP32 powered from the **UART** port / its 5 V supply.
3. Optional but recommended on **grounded-negative 24 V banks**: put a USB galvanic isolator (e.g. ADuM3160) in the cable; the inverter port is usually isolated internally but not always. Never run a laptop on mains *and* a non-isolated inverter bank without understanding the ground path.

Watch the ESP32 come up (optional serial console, `pio device monitor -b 115200` on the **UART** port). Healthy boot looks like:
```
[AP] SSID=SunnySideUp-ESP32 IP=192.168.4.1
[STA] Connecting to <your-ssid> -> ...
[USB-OTG] Device attached VID=1A86 PID=7523
[USB-OTG] CH340 ready (IN=0x82 OUT=0x02)
[AUTO] Discovered Sunny Side Up server: http://192.168.0.101:3100
```
`VID=1A86` = the CH340 USB-serial chip inside PowMr/SRNE/Voltronic units ✔.

### What can go wrong

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 11 📖 | No `Device attached` line | Wrong ESP32 port, a charge-only cable, or no OTG adapter | Use the **native USB** port; try a different data cable; inverter must be on |
| 12 📖 | `Device attached` but `inverterOnline:false` forever | Wrong protocol/baud (very common!) | `/setup` → choose the right protocol. Voltronic/Axpert = **2400**, everything else 9600 (EG4/Lux 19200) |
| 13 📖 | Online, but numbers are garbage/zero | Inverter uses a different slave ID / register map | Check `http://<esp-ip>/api/debug/raw` (raw frame) and compare with `/api/debug/expected` on the server |
| 14 📖 | ESP32 reboots every few minutes at night | The reboot watchdogs: if the PC is off/asleep for >180 s the board reboots (max one per 15 min). Readings keep being logged to flash and are replayed when the PC returns | Expected behaviour. Keep the PC awake, or run the server on an always-on box (Raspberry Pi/Docker, see README) |

---

## 5. Confirm the link end-to-end

On the PC dashboard open **Settings → Connection** tab. Within ~15 s a panel **"Discovered ESP32-S3 Bridges on LAN (1)"** lists the unit with its IP, protocol and baud. Readings then appear every 5 s.

Command-line proof (replace the IP):
```bash
curl -s http://127.0.0.1:3100/api/discovery/bridges | jq
curl -s http://<esp-ip>/api/status | jq '{staIp,transport,inverterOnline,srvAgeSec,invAgeSec,buffered}'
curl -s "http://127.0.0.1:3100/api/logs?limit=1" | jq
```
Good looks like: `inverterOnline:true`, `srvAgeSec` < 10, `buffered:0`.

Mini-dashboard served by the ESP32 itself: `http://<esp-ip>/` (plus `/logs`, `/setup`, `/update` for OTA).

### Verify the inverter's registers: *Raw Output Inspector & Expected-vs-Actual Compare* ✅
Settings → **Connection** tab → **▸ Open Raw Output Inspector & Expected-vs-Actual Compare**. Use this the first time you connect, and any time numbers look wrong.

1. Make sure the protocol/model selected here matches the inverter (and the ESP32 `/setup` page).
2. The panel shows the **expected raw format** for that protocol (e.g. PowMr/SRNE: `Modbus RTU FC 0x03 JSON dump: { b0[16] @ 0x0100, b1[16] @ 0x0210, b2[6] @ 0x0220 }`) plus a sample frame (**Load Sample**).
3. Type the ESP32's IP and click **Fetch Live from ESP32** — the server reads the board's `/api/debug/raw` for you (no browser CORS problem). Or paste a raw dump yourself.
4. Click **Compare Actual vs Expected**. Every field is checked against the engineering range for your model and reported **OK / WARN / MISMATCH**, with a hint.

Example (verified against the real endpoint): sample frame → `PASS — 9 OK`. Feed a battery-voltage register 10× too large and you get
`batteryVolts: expected 18.7–31.7 V (24V class), actual 257 V → MISMATCH — Looks 10x too high — likely missing a 0.1x register multiplier (actual/10 = 25.70 V)`.

How to read it:
- **All OK** → the wiring, baud and protocol are right; any remaining oddities are display/ingestion, not the link.
- **Scaling MISMATCH (10×/100×)** → wrong model profile or firmware register scale; pick the right model, or report the raw frame.
- **Parse error / most fields missing** → wrong protocol or baud (Voltronic 2400, EG4 19200, others 9600), or a different slave ID.
- **Fetch fails (HTTP 502)** → the PC can't reach the ESP32 IP (different VLAN, or ESP32 offline). Same data by hand: `curl http://<esp-ip>/api/debug/raw`.
- It needs the inverter **online**; with nothing plugged in the board has no frame to return.

CLI equivalents: `GET /api/debug/expected?protocolId=powmr_srne`, `POST /api/debug/compare {"protocolId":"powmr_srne","frame":"<raw>"}`, `POST /api/debug/fetch-esp32 {"esp32Host":"<ip>"}`.

### What can go wrong

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 15 🔧✅ | ESP32 **is discovered** (green panel) but **no readings arrive**; ESP32 shows `srvAgeSec` growing; PC log says nothing | Server bound to `127.0.0.1` (the old `install.sh` default) → LAN POSTs get *connection refused*, while discovery (UDP) still works, which makes it look healthy | Fixed: installer now binds `0.0.0.0` by default, and the server logs a loud warning if it is loopback-only. Existing install: set `HOST=0.0.0.0` in `.env.local`, restart |
| 16 ✅ | Everything discovered, every POST returns **HTTP 401** | You set `API_TOKEN` on the server; the ESP32 doesn't have it (discovery deliberately never broadcasts secrets) | Put the same token in the ESP32 `/setup`-page/`secrets.h` **and** in the dashboard's API-token box (Config panel). Or unset `API_TOKEN` on a trusted LAN |
| 17 📖 | Not discovered at all | UDP broadcast blocked: guest-network client isolation, VLAN, VPN (Tailscale/WireGuard) grabbing the route, or `ufw` blocking 41337/udp | Same SSID/VLAN for both; `sudo ufw allow 41337/udp`; or enter the Server URL manually on `/setup` |
| 18 ✅ | Discovery advertises the wrong IP (docker0/VPN/172.x) | PC has several interfaces | `ADVERTISE_HOST=192.168.0.101` in `.env.local` / environment, restart |
| 19 ✅ | Data shows up, but at **1970** / "no data today", old rows get squashed | ESP32 has Wi-Fi but **no internet** → NTP unreachable → timestamps `1970-01-01` | Fixed: the server replaces impossible timestamps with receive time (marks `extra.clockUnsynced`). Better still, give the LAN internet or a local NTP server |
| 20 ✅ | Two PCs, one ESP32 | Only one can receive pushes | The second one auto-*pulls* `/api/latest` every 5 s (no backlog, no inverter commands). Pick one primary PC |

---

## 6. Recommended hardening (2 min)

```bash
# .env.local in the install folder (script install)  or  ~/.local/share/dev.pitcockchris79.citos-sunny-side-up/.env.local (desktop app)
API_TOKEN=$(openssl rand -hex 24)
```
- Enter the same token in the ESP32 `/setup` page and the dashboard's Config panel.
- Change the **AP password** (`sunnysideup`) and **OTA password** — the defaults are public.
- Never expose port 3100/3000 to the internet. For remote viewing use Tailscale/WireGuard.

---

## 7. (Optional) Re-flashing / building the firmware yourself

```bash
cd firmware/esp32s3_powmr_wifi
pio run                      # creates include/secrets.h from the template on first build (🔧 fixed)
pio run -t upload            # board on the UART port; add --upload-port /dev/ttyACM0 if needed
pio device monitor -b 115200
```
| # | Symptom | Fix |
|---|---|---|
| 21 🔧✅ | `fatal error: secrets.h: No such file or directory` on a fresh clone | Fixed: `ensure_secrets.py` pre-build hook copies `secrets.h.example`. (Real credentials are git-ignored on purpose — edit `include/secrets.h`, or just use `/setup`.) |
| 22 ✅ | `warning: "ARDUINO_USB_MODE" redefined` | Harmless; the project intentionally forces USB-OTG mode |
| 23 📖 | `Permission denied: /dev/ttyACM0` | `sudo usermod -aG dialout $USER`, log out/in. Also uninstall `brltty` if it steals the port |
| 24 📖 | Upload hangs at "Connecting…" | Hold **BOOT**, tap **RESET**, release BOOT; try the UART port instead of USB |
| 25 📖 | Over-the-air updates | `http://<esp-ip>/update` (user `admin`, OTA password) or `pio run -t upload --upload-port sunnysideup-esp32.local` |

Factory/bench self-test: `curl http://<esp-ip>/api/test/selftest` or `python3 scripts/factory_qa.py --port /dev/ttyACM0 --variant usb` (needs a GPIO17↔18 loopback jumper for the UART check).

---

## 8. Quick troubleshooting flow

```text
Dashboard empty?
├─ http://<esp-ip>/api/status unreachable?  → ESP32 not on Wi-Fi: redo §3 (check 2.4 GHz!)
├─ inverterOnline:false?                    → §4: cable/OTG port/protocol/baud
├─ srvAgeSec large, buffered growing?       → ESP32 can't reach PC: §5 #15–18 (host binding, token, firewall, IP)
├─ rows arrive but chart empty/old?         → §5 #19 timestamps / clock
└─ app window "Not Found"/blank?            → §1 #1–2, check server.log
```

Useful commands:
```bash
tail -f ~/.local/share/dev.pitcockchris79.citos-sunny-side-up/server.log   # desktop app server
tail -f ~/sunny-side-up/data/server.log                                    # script install
ss -ltnup | grep -E ':(3000|3100|41337)\b'                                 # who owns the ports
sudo tcpdump -ni any udp port 41337                                        # do discovery packets cross the LAN?
```

---

## 9. Known limitations (honest list)

- **Real hardware was not available for this write-up.** USB-OTG enumeration, the CH340 handshake and Modbus decoding are 📖 (source-reviewed). Network discovery, ingestion, token handling, installer, firmware build and the Tauri app were exercised ✅ against a simulated ESP32 on an isolated virtual LAN.
- Not every `.deb` that is already in the wild contains fix #1; reinstall from 2.2.2+.
- Reboot watchdogs still reboot a *working* unit if the PC is unreachable for 3 min (#14). A smarter "check the gateway first" heuristic would stop pointless reboots on laptop sleep.
- Firmware examples and the script installer use different default ports (3100 vs 3000). Discovery hides this; manual URLs do not — match them.
