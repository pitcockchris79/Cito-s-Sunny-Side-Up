# Sunny Side Up — Quickstart card (print + laminate)

This is the single page that ships inside every kit box. Designed to fit on
US Letter (8.5"×11") or A4 paper, double-sided, then laminated. Cut along the
dashed lines after lamination.

Print instructions:
- 1 sheet US Letter or A4, double-sided
- Laminate in 5 mil pouches (Staples / Amazon)
- Trim to 8"×10" (US) or 21×29.7 cm (A4)
- 2-hole punch at the top so it can hang in the customer's enclosure

---

# FRONT — Wiring

```
┌────────────────────────────────────────────────────────────────┐
│ ☀️ Sunny Side Up — Quickstart                                  │
│                                                                  │
│ What's in the box:                                               │
│  [1] ESP32-S3 (USB-C)     [2] MAX485 module                     │
│  [3] DS18B20 probe        [4] Mean Well 5V PSU                  │
│  [5] RS485 cable (2 m)    [6] USB-C cable                       │
│                                                                  │
│ Step 1: AC mains → Mean Well PSU                                │
│   ┌──────────────┐                                              │
│   │  AC mains    │                                              │
│   │  L  N  ⏚    │ ← 3A inline fuse on L (not included)         │
│   └──────┬───────┘                                              │
│          │                                                       │
│          ▼                                                       │
│   ┌──────────────┐                                              │
│   │ Mean Well    │                                              │
│   │ HDR-15-5     │                                              │
│   │ L  N  ⏚     │                                              │
│   │      +V -V  │                                              │
│   └──┬──────────┘                                              │
│      │  +V (red)  -V (black)                                    │
│      ▼                                                          │
│   ┌──────────────┐                                              │
│   │  ESP32-S3    │                                              │
│   │  5V  GND     │ ← also power the MAX485 module from here   │
│   └──┬───────────┘                                              │
│      │                                                          │
│      ▼                                                          │
│   ┌──────────────┐                                              │
│   │  MAX485      │                                              │
│   │  VCC  GND    │                                              │
│   │  RO  DI      │ ← RO→GPIO16, DI→GPIO17, DE+RE→GPIO4        │
│   │  DE  RE      │                                              │
│   │  A   B       │ ← to inverter RS485 port                    │
│   └──┬───────────┘                                              │
│      │                                                          │
│      ▼ A (red), B (black), shield drain to ⏚                   │
│   [ RS485 cable, 2 m ]                                          │
│                                                                  │
│ Step 2: DS18B20 → ESP32                                         │
│   Red    → 3.3V                                                 │
│   Black  → GND                                                  │
│   Yellow → GPIO15  (with 4.7 kΩ pull-up to 3.3V — pre-installed)│
│                                                                  │
│ Step 3: Inverter side                                           │
│   Most inverters use RJ45 for RS485:                            │
│     EPEver Tracer:   pin 5 = A, pin 6 = B                      │
│     Victron SmartSolar: pin 3 = A, pin 6 = B                    │
│     Growatt:          pin 3 = A, pin 4 = B (varies by model)   │
│   ⚠ If handshake fails, SWAP A and B — harmless and fixes 90%  │
│                                                                  │
│ Step 4: Power up                                                │
│   Plug Mean Well into 120/240 VAC. ESP32 boots in 3 seconds.    │
│   ESP32 connects to Wi-Fi (or runs as AP — see BACK)            │
└────────────────────────────────────────────────────────────────┘
```

# BACK — First boot + dashboard

```
┌────────────────────────────────────────────────────────────────┐
│ ☀️ Sunny Side Up — First Boot                                   │
│                                                                  │
│ Option A: Wi-Fi AP mode (default, no router needed)             │
│   1. Power on. Wait 10 seconds.                                 │
│   2. On your phone/laptop, join Wi-Fi network                   │
│      SSID: SunnySideUp-XXXX   (XXXX = last 4 of MAC)            │
│      Password: solarmonitor                                     │
│   3. Browse to http://192.168.4.1:3000                          │
│                                                                  │
│ Option B: Join your home Wi-Fi                                  │
│   1. Download the Sunny Side Up flasher tool (see GitHub README)│
│   2. Connect ESP32 via USB-C                                    │
│   3. Run: ./flash-wifi.sh "YourSSID" "YourPassword"             │
│   4. Power-cycle. ESP32 joins your Wi-Fi.                       │
│   5. Find the IP on your router's DHCP table                    │
│   6. Browse to http://<that-ip>:3000                            │
│                                                                  │
│ What you should see:                                            │
│  ┌─────────────────────────────────────────┐                    │
│  │ ☀️ Sunny Side Up — Solar Monitor  ●Local │                    │
│  ├─────────────────────────────────────────┤                    │
│  │ [Topology: Grid-tied / Hybrid / Off-grid]│                    │
│  │ [Metric cards: PV watts, AC watts, eff] │                    │
│  │ [Charts: 24h PV/AC power, panel temp]   │                    │
│  │ [Log table: latest readings]            │                    │
│  │ [AI Analyst panel: click to run]        │                    │
│  └─────────────────────────────────────────┘                    │
│                                                                  │
│ Click "Seed Sample Data" to see realistic charts immediately.   │
│                                                                  │
│ Optional: Google Gemini AI analysis                             │
│   1. Get a free API key at https://aistudio.google.com/apikey    │
│   2. SSH into the ESP32, add to /etc/sunny-side-up/config:      │
│        GEMINI_API_KEY=***                                      │
│   3. Restart the dashboard                                      │
│   4. Click "Run AI Analysis" for efficiency diagnostics         │
│                                                                  │
│ ─────────────────────────────────────────────────────────────── │
│ Need help?                                                       │
│   • Docs: github.com/pitcockchris79/Cito-s-Sunny-Side-Up        │
│   • Issues: github.com/.../issues                                │
│   • Email: see Tindie listing                                    │
│   • Warranty: 1 year hardware (see Tindie listing)              │
│                                                                  │
│  ⚠ HIGH VOLTAGE WARNING                                         │
│  AC mains wiring can kill. Turn off breaker before              │
│  touching any AC connection. Hire a licensed electrician        │
│  if you're not comfortable.                                     │
└────────────────────────────────────────────────────────────────┘
```

---

## Design notes

- ASCII art on the front because it survives any printer and any future
  translation. If you want a real schematic, hire a graphic designer for
  $50-100 on Fiverr. The ASCII version is good enough for installation.
- Daisy-chained layout (Mean Well → ESP32 → MAX485 → cable) reads
  top-to-bottom like the actual wiring order. Easy to follow with the
  parts in your hand.
- Back side has both AP-mode and join-Wi-Fi paths because the customer's
  first question is "how do I see the dashboard" and we want them
  unblocked in under 60 seconds.
- The 90% "swap A and B" callout on the front saves a support ticket on
  every 10th install. Worth the space.
- The high-voltage warning at the bottom is liability protection. Keep it.

## Future revisions

- v2: replace ASCII art with actual schematic (after you hire the
  designer)
- v2: add the EASUN SMHA pin mapping once that firmware ships
- v2: add Wi-Fi onboarding via Bluetooth (ESP32-S3 supports it; lets the
  customer skip the AP dance entirely)