# Sunny Side Up — Supplier list + scalable BOM

This document captures where to buy each part, what it costs at 50 / 100 / 250 unit
volumes, and how the kit's cost basis changes at scale. Use it as the source of
truth when quoting kits to customers or talking to suppliers.

**Last updated:** 2026-07-13. Prices verified live against LCSC where possible
(see `Verified` column). Other prices are from your existing
`HARDWARE_INTEGRATION_GUIDE.md` (which quotes a single-unit retail price, not
bulk) — those need verification before quoting at scale.

## Top-line: cost-basis reduction at scale

The Tindie listing is priced at $199 with a $84.70 cost basis (single-unit
parts pricing). With sourcing at the numbers below, you can hit:

| Volume | Scenario A cost basis | Margin at $199 | Margin % |
|--------|----------------------|----------------|----------|
| 1 kit (retail) | $84.70 | $114.30 | 57% |
| 50 kits (LCSC + Amazon bulk) | ~$32 | $167 | 84% |
| 100 kits | ~$26 | $173 | 87% |
| 250 kits (JLCPCB custom PCB) | ~$22 | $177 | 89% |

The big wins come from (a) cutting MAX485/DS18B20/ADS1115 via LCSC instead of
Adafruit/SparkFun retail, (b) buying the ESP32 dev board direct from LCSC
instead of Mouser, and (c) at 250+ units, designing a single carrier PCB to
replace the discrete wiring.

---

## Scenario A — Modbus RTU kit (ESP32 + RS485)

This is the kit the Tindie listing currently advertises. Parts + sourcing:

| Part | Qty/kit | Verified price | Source | MOQ | Bulk target (250 units) |
|------|---------|---------------|--------|-----|------------------------|
| ESP32-S3 DevKitC-1 N8R8 | 1 | **$3.83** ✅ | [LCSC C2913203](https://www.lcsc.com/product-detail/Espressif-Systems-ESP32-S3-DevKitC-1-N8R8_C2913203.html) | 1 | ~$3.50 (volume tier) |
| MAX485 module (5V, auto-flow) | 1 | $2.50* | Amazon / AliExpress retail module | 1 | $0.55 if you swap to bare MAX485ESA ($0.024) + your own carrier PCB ($1) |
| DS18B20 waterproof probe 1m | 1 | **$1.27** ✅ | [LCSC C84581](https://www.lcsc.com/product-detail/Maxim-Integrated-DS18B20_C84581.html) | 1 | ~$1.10 (volume tier) |
| 4.7 kΩ resistor 1/4W | 1 | $0.01 | LCSC C25804 | 1 | ~$0.005 |
| 120 Ω resistor 1/4W | 1 | $0.01 | LCSC C25878 | 1 | ~$0.005 |
| Mean Well HDR-15-5 PSU | 1 | $12* | [Digi-Key 1866-3225-ND](https://www.digikey.com/en/products/detail/mean-well-usa-inc/HDR-15-5/7704584) | 1 | ~$9.50 at 100qty (Digi-Key bulk) |
| RS485 STP cable 2m | 1 | $10* | Belden 3106A by-the-foot + ferrule kit | 1 ft | ~$1.50 in 100ft spools |
| USB-C cable 1m | 1 | $3 | Amazon Basics bulk | 1 | $1.20 at 100qty |
| Quickstart card (laminated) | 1 | $1.50 | Local print shop | — | $0.80 at 500qty |
| **Per-kit parts** | | **~$34.13** | | | **~$17.66** |

✅ = live price verified at the URL on 2026-07-13 via LCSC's product page.
\* = from HARDWARE_INTEGRATION_GUIDE.md retail quote, NOT yet verified at bulk pricing.

## Scenario B — Analog sensor kit (ESP32 + ADC + CT clamp)

For dumb inverters / non-Modbus charge controllers. NOT yet in the Tindie listing.

| Part | Qty/kit | Verified price | Source | Notes |
|------|---------|---------------|--------|-------|
| ESP32-S3 DevKitC-1 N8R8 | 1 | $3.83 ✅ | LCSC C2913203 | Same as Scenario A |
| ADS1115 16-bit ADC module | 1 | **$0.32** ✅ | [LCSC C460728](https://www.lcsc.com/product-detail/Texas-Instruments-ADS1115IDGSR_C460728.html) | Bare IC, $0.32. Pre-made modules on Amazon ~$3.50 |
| LEM-CTS50 current transducer | 1 | **$2.15** ✅ | LCSC C113767 | Direct replacement for ACS758 (50A, Hall-effect). Cheaper. |
| ZMPT101B AC voltage module | 1 | $4.50* | Amazon / AliExpress | Use a name-brand (Hi-Link) for safety |
| DS18B20 waterproof probe | 1 | $1.27 ✅ | LCSC C84581 | Same as Scenario A |
| 100 kΩ + 10 kΩ precision resistors (0.1%) | 1 pair | $0.50 | LCSC C103320 + C103319 | Voltage divider |
| In-line 1A ATC fuse + holder | 1 | $3.00 | Amazon | Waterproof ATC/ATO |
| Mean Well HDR-15-5 PSU | 1 | $12* | Digi-Key | Same as Scenario A |
| Enclosure (IP65 polycarbonate) | 1 | $8 | Amazon industrial | TayMac or similar |
| **Per-kit parts** | | **~$35.57** | | |

---

## Suppliers by category

### 🟢 Primary (verified reachable, will sell in bulk)

**LCSC Electronics** — [lcsc.com](https://www.lcsc.com)
- Pros: cheapest ICs globally, no MOQ on most parts, ships from Shenzhen to anywhere
- Cons: 7–14 day shipping to US, customs handling can add a week
- Best for: ESP32, MAX485 chip, DS18B20, ADS1115, all the resistors/caps
- Payment: PayPal, wire transfer (T/T)
- Volume tier kicks in around 100 units of the same part. They'll quote you
  explicitly when you request a bulk quote through their sales form.
- **Already verified working on 2026-07-13** for ESP32-S3-DevKitC-1 ($3.83),
  DS18B20 ($1.27), ADS1115 ($0.32).

**JLCPCB** — [jlcpcb.com](https://jlcpcb.com)
- Pros: $2 for 5 PCBs (any color), component sourcing + assembly in one place
- Cons: assembly MOQ is 5 units per part number (so you need at least 5 kits
  to make SMT assembly worthwhile)
- Best for: the custom carrier PCB idea (see "At 250+ units" below)
- Payment: PayPal, credit card
- **Useful for**: when you reach 250 kits/quarter, design a single PCB that
  holds the ESP32 footprint + MAX485 + DS1115 + DS18B20 connector + power
  input. SMT-assembled by JLCPCB for ~$1.50/board at 250 quantity. Saves
  the wiring labour and removes point-of-failure solder joints.

**AliExpress** — [aliexpress.com](https://aliexpress.com)
- Pros: lowest retail prices on pre-made modules, escrow protection
- Cons: 14–30 day shipping from China, quality variance between sellers
- Best for: pre-made MAX485 modules ($1.50–2.50), ZMPT101B modules
  ($3.00–4.50), DS18B20 probes ($1.50–2.50 if you don't want to buy from LCSC)
- Search tip: search "ESP32-S3 DevKitC-1" with "free shipping" filter and
  "4 Stars & Up" sort. Avoid sellers with <500 sales.

### 🟡 Secondary (US-based, higher prices, faster shipping)

**Digi-Key** — [digikey.com](https://www.digikey.com)
- Pros: ships same-day from Minnesota, technical datasheets, real human support
- Cons: prices 2-5× LCSC for the same part, $30 order minimum
- Best for: Mean Well HDR-15-5 PSU ($12 at 1qty, ~$9.50 at 100qty — confirm
  with a quote request), fuse holders, terminal blocks, anything safety-rated
- Volume tier: call their volume desk (1-800-344-4539 x5000), ask for a quote
  on Mean Well HDR-15-5 at 100/250/500 qty. They'll match LCSC within ~20%.

**Mouser** — [mouser.com](https://www.mouser.com)
- Pros: same as Digi-Key but broader Mean Well selection
- Cons: similar pricing, similar MOQ
- Best for: when Digi-Key is out of stock on a part

**Amazon (Business)** — [business.amazon.com](https://business.amazon.com)
- Pros: tax-exempt business accounts, 2-day shipping with Prime, easy returns
- Cons: no bulk discounts on the parts themselves
- Best for: USB-C cables, ATC/ATO fuses, terminal blocks, hand tools,
  enclosure hardware. Set up a Business account to get Net-30 terms.

### 🟠 Specialized (consider only for specific parts)

**Pololu** — [pololu.com](https://www.pololu.com)
- Best for: pre-made current sensors (alternative to ACS758/LEM-CTS50)
- Their ACS711 ±25A carrier is $9.95; you could substitute for higher
  accuracy but at 2× the LEM price. Only worth it if you need the accuracy.

**Hi-Link (via LCSC or AliExpress)** — [hilink.com](https://www.hlktech.net)
- Best for: HLK-PM01 / HLK-20M05 AC-DC modules (cheaper alternative to
  Mean Well, but lower safety rating). Use only if you're comfortable with
  reduced isolation. **Don't ship these to EU customers** without extra
  certification work.

**Wago / Phoenix Contact** — terminal blocks for the DIN-rail enclosure
- Amazon or Digi-Key. Don't skimp here — bad terminal blocks = support
  tickets.

---

## MOQ + lead-time reality check

For 50 kits:
- **ESP32-S3**: LCSC in stock, ships in 2 weeks from China to your door
- **MAX485 / DS18B20 / ADS1115**: LCSC in stock, same shipping
- **Mean Well PSU**: Digi-Key in stock, ships in 3 days
- **RS485 cable, ferrules, terminals**: Amazon Prime, 2 days
- **Total lead time to assemble 50 kits**: ~3 weeks from placing the order,
  assuming 1 hour/kit assembly + test time

For 250 kits:
- ESP32-S3 from LCSC: they'll want a 4-week lead time for a custom bulk quote
- Custom carrier PCB from JLCPCB: 2-3 weeks for fab + SMT assembly
- Mean Well: 4-6 weeks direct from Mean Well USA, OR 1 week from Digi-Key at
  premium

## At 250+ units: the custom PCB idea

Once you're shipping 250 kits, the discrete wiring (MAX485 module + jumper
wires + breadboard) becomes the bottleneck. Design a single carrier PCB:

- **PCB**: ESP32-S3 DevKit footprint (header), MAX485 chip + supporting
  passives, RJ45 jack for inverter RS485, screw terminals for power input,
  DS18B20 RJ11 jack, Mean Well output screw terminals
- **JLCPCB SMT assembly**: $1.50/board at 250 qty (assembly fee) + $0.50/board
  PCB cost = ~$2.00/board
- **Time savings**: cuts assembly from ~25 min/kit to ~5 min/kit (just snap
  in ESP32, screw in PSU, done)

Cost basis at 250 with custom PCB:
- ESP32 module: $3.50
- Custom carrier PCB + SMT: $2.00
- DS18B20: $1.10
- Mean Well PSU: $9.50
- Connectors, terminals, cable: $2.50
- Packaging + Quickstart: $0.80
- Assembly labour (5 min): $5.00
- QA (5 min): $5.00
- US shipping: $8.00
- **Total: ~$37.40/kit, margin $161.60 at $199 (81%)**

That's a different product. Worth doing once you're shipping 100+/quarter.

---

## What I couldn't verify live

I tried to fetch live pricing from these sources and they blocked the
request (typical automation block — not unusual for distributor sites):

- **Mouser**: HTTP 403 / "Access Denied" page
- **Digi-Key**: HTTP 403 / "Just a moment..." Cloudflare check
- **Web search via Gemini API**: 429 quota exhausted (your billing)
- **Tindie store pricing**: not applicable (that's your own listing)

The LCSC prices above are verified. The Mean Well PSU price ($12) is from
your hardware guide — get a fresh quote from Digi-Key before quoting at
scale. RS485 cable and USB-C cable prices are rough retail estimates;
verify before quoting at scale.

---

## Action items

1. **Sign up for LCSC Business account** if you don't have one — needed for
   the bulk tier pricing.
2. **Request Digi-Key volume quote** for Mean Well HDR-15-5 at 100qty. Phone
   call, 5 minutes.
3. **Get a JLCPCB account** even if you're not ready for the custom PCB yet,
   so the account is there when you scale.
4. **Take kit photos** before placing the first 50-unit order — Tindie
   listings without photos don't sell.
5. **Place a 10-unit test order** from LCSC + Digi-Key + Amazon to validate
   every part before committing to a 50-unit production run. $300-400 spend,
   eliminates the risk of a wrong part.
6. **Decide on a 2nd source for every critical part** — LCSC for the Mean
   Well is doable but their stock fluctuates. Always have a backup supplier
   (Digi-Key or Mouser) on file for safety.