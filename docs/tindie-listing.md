# Tindie listing — Sunny Side Up pre-flashed telemetry kit

> **Status:** Draft. Copy-paste into Tindie's listing editor once photos are taken.
> **Asking price:** $199 USD + shipping
> **Lead time:** 5–7 business days (Chris assembles + flashes + tests each unit by hand)
> **Shipping:** USPS First Class (US), USPS International First Class (international). Ships from ZIP XXXXX. Tracked.

---

## Listing title (Tindie 80-char limit)

> Pre-Flashed Solar Telemetry Kit — ESP32 + RS485 Modbus for EPEver / Victron / Growatt

## Short blurb (Tindie ~250 char preview)

> Plug-and-play solar monitor. Pre-flashed ESP32-S3 + MAX485 + DS18B20. Polls your inverter over Modbus RS485, streams volts / amps / watts / temp to the Sunny Side Up local dashboard. No cloud, no subscriptions, no telemetry leaving your network. Open-source firmware.

## Full description

### What's in the box

- **1× ESP32-S3 DevKitC-1** (USB-C, 4 MB Flash) — pre-flashed with the Sunny Side Up firmware, ready to plug into your router
- **1× MAX485 TTL → RS485 module** (5 V, automatic flow control) — wired and pinned
- **1× DS18B20 waterproof temperature probe** (1 m cable) — adhesive-backed for PV panel backsheet mounting
- **1× 4.7 kΩ pull-up resistor** (pre-soldered on the DS18B20 lead)
- **1× 120 Ω RS485 termination resistor** (in baggie, install only if your RS485 run > 10 m)
- **1× Mean Well HDR-15-5 DIN-rail 5 VDC PSU** (100–240 VAC input) — for permanent install
- **2 m Shielded Twisted Pair RS485 cable** (Belden 3106A or equiv) — pre-stripped, ferrule-crimped, labelled A / B / shield
- **1× Printed Quickstart Card** (laminated, 1 page) — wiring diagram + DIP-switch settings + first-boot instructions
- **1× USB-C cable** (1 m) — for the dev/test path before you wire to mains

### What you'll need (not included)

- A 100–240 VAC mains tap near your inverter (one outlet, or a wire into your breaker panel via a 3 A fused switch)
- A small Phillips screwdriver
- A computer on the same LAN as the ESP32 (any OS) to view the dashboard at `http://<esp32-ip>:3000`

### What it does

Once powered, the ESP32 polls your inverter's Modbus registers every 5 seconds and serves a self-hosted web dashboard at `http://<esp32-ip>:3000`. Open it in any browser. You get:

- Real-time DC volts, amps, watts (PV array)
- Real-time AC volts, amps, watts (inverter output)
- Calculated conversion efficiency (%)
- Panel temperature (DS18B20)
- Battery state-of-charge (if your inverter reports it — EPEver and Growatt do, Victron requires extra wiring)
- Optional: Google Gemini AI diagnostic reports (you supply your own API key, free tier OK)

### Supported inverters / charge controllers

This kit is wired for **Modbus RTU over RS485**. Confirmed working with:

- **EPEver Tracer** series (Tracer AN, Tracer BN, Tracer BP) — Modbus register map baked into firmware, works out of the box
- **Growatt** hybrid inverters (SPR / SPH / MIN / MOD series) — register map baked in
- **Victron SmartSolar** charge controllers — register map baked in

For **EASUN SMHA** inverters and other community-contributed register maps, check the [project repo](https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up) — the SMHA map is in progress as of 2026-07-13.

If your inverter doesn't speak Modbus RTU, you'll need the **analog sensor variant** (CT clamp + ZMPT101B + ADS1115) — that's a separate kit, not this one. Email me if you want one.

### What's local-first (and why we made it)

The dashboard runs entirely on the ESP32 + your browser. No cloud account, no subscription, no telemetry leaves your network. Source code is MIT-licensed. You can audit every line that runs on your hardware.

### Installation

1. **Wire the 5 V PSU** to a 100–240 VAC mains tap. Protect the AC side with a 3 A inline fuse.
2. **Mount the ESP32** in your weatherproof enclosure (IP65 polycarbonate recommended, not included).
3. **Connect the MAX485** A / B terminals to your inverter's RS485 port (most are on RJ45 — see your inverter's pin-out manual; the included Quickstart Card has the common mappings).
4. **Stick the DS18B20** to the back of one of your PV panels (aluminum tape, not included).
5. **Plug in USB-C power** (development) or rely on the 5 V PSU (production).
6. **Open** `http://<esp32-ip>:3000` from any computer on your LAN. Done.

Full wiring diagrams and pin mappings are in the project's [Hardware Integration Guide](https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up/blob/main/HARDWARE_INTEGRATION_GUIDE.md).
- The printed quickstart card that ships in every kit is reproduced at [`docs/quickstart-card.md`](https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up/blob/main/docs/quickstart-card.md).
- Production-floor assembly procedure + 7-stage QA test plan at [`docs/assembly-and-qa.md`](https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up/blob/main/docs/assembly-and-qa.md).

### Bill of materials — what your $199 buys

| Component | Qty | Unit cost | Total |
|-----------|-----|-----------|-------|
| ESP32-S3 DevKitC-1 | 1 | $6.00 | $6.00 |
| MAX485 TTL→RS485 module | 1 | $2.50 | $2.50 |
| DS18B20 waterproof probe | 1 | $3.50 | $3.50 |
| 4.7 kΩ resistor | 1 | $0.10 | $0.10 |
| 120 Ω termination resistor | 1 | $0.10 | $0.10 |
| Mean Well HDR-15-5 PSU | 1 | $12.00 | $12.00 |
| RS485 STP cable (2 m) | 1 | $10.00 | $10.00 |
| USB-C cable | 1 | $3.00 | $3.00 |
| Quickstart card (laminated, printed) | 1 | $1.50 | $1.50 |
| **Parts subtotal** | | | **$38.70** |
| Assembly labour (~25 min) | | | $25.00 |
| Test + QA (~10 min, logged) | | | $10.00 |
| Packaging (ESD bag + box + label) | | | $3.00 |
| Shipping (US, flat) | | | $8.00 |
| **Cost basis** | | | **$84.70** |
| **Margin** | | | **$114.30** |

That's ~57% gross margin per kit. Sustainable. Listed price includes US shipping; international shipping is extra.

### Support

- **Email** (preferred): see the maintainer profile link on the listing
- **GitHub Issues**: https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up/issues — public, others can benefit from answers
- **Discord**: link in the README (coming soon)
- **Response time**: 24–48 hours on weekdays. Weekend best-effort.

### Returns / warranty

- **30-day return** for any reason. Buyer pays return shipping. Full refund of kit price (not original shipping).
- **1-year warranty** on hardware defects (PSU, ESP32, MAX485, DS18B20). If it stops working under normal use, ship it back and I'll repair or replace.
- **No warranty** on firmware. You get the source code; you can fix it yourself.

### Why I'm selling this

I built Sunny Side Up because I run an off-grid solar setup and got tired of cloud-only monitoring solutions that lock your data behind subscriptions. The kit exists because soldering one of these by hand takes ~25 minutes and most people don't want to do that. If you'd rather solder it yourself, the BOM is right there — buy the parts yourself and flash the firmware from the repo.

### Photos

_(Coming soon — these will show the assembled kit, the wired-up installation, and the dashboard running. Will replace this section when photos exist.)_

In the meantime, the wiring schematic and assembly diagrams are in the [Hardware Integration Guide](https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up/blob/main/HARDWARE_INTEGRATION_GUIDE.md).

---

## Tag suggestions for Tindie

`solar, esp32, modbus, rs485, epever, victron, growatt, off-grid, telemetry, monitor, renewable, energy, diy`

---

## Pre-flight checklist before publishing

- [ ] Take 4 photos: (1) assembled kit on a desk with ruler for scale, (2) wiring close-up showing labeled A/B/shield, (3) DS18B20 stuck to a PV panel, (4) dashboard open in a browser
- [ ] Decide shipping zones + rates (USPS First Class, USPS International, USPS Priority)
- [ ] Set up Tindie Payments (Stripe or PayPal)
- [ ] Create a Tindie seller profile with the same GitHub username (`pitcockchris79`)
- [ ] Test order fulfillment with one self-ship to confirm packaging
- [ ] Add the listing URL to README "Pre-flashed kit" section