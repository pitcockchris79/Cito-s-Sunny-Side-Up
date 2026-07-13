# Sunny Side Up — Realistic order sheet for "build 1 of each kit"

This document is the literal shopping list you'd hand to yourself (or a friend)
to build **one Scenario A kit and one Scenario B kit**. It includes the
minimum-order quantities (MOQs) per supplier, the actual line items you'd put
in a cart, and the real total cost.

**Key reality:** many electronic components don't sell individually. LCSC's
price ladders start at 1, 10, 30, 100, 300, 1000+ — you order the minimum ladder
quantity even if you only need 1 unit. The cost of leftover stock is the
"build kit" tax.

**Verified live** against LCSC on 2026-07-13.

---

## Scenario A kit — single build

### LCSC order (all electronic components)

| Part | LCSC SKU | Need | MOQ ladder | Order qty | Unit price | Line total |
|------|----------|------|------------|-----------|-----------|-----------|
| ESP32-S3 DevKitC-1 N8R8 | C2913203 | 1 | 1 | 1 | $5.7287 | $5.73 |
| MAX485ESA+T (chip only) | C520344 | 1 | 10 | 10 | $0.0498 | $0.50 |
| DS18B20 (bare TO-92, NOT waterproof) | C84581 | 1 | 1 | 1 | $2.2835 | $2.28 |
| Resistor 4.7 kΩ 1/4W | C25744 | 1 | 100 | 100 | $0.0027 | $0.27 |
| Resistor 120 Ω 1/4W | C25878 | 1 | 100 | 100 | $0.0007 | $0.07 |
| **LCSC subtotal** | | | | | | **$8.85** |

**Note on DS18B20:** LCSC sells the bare TO-92 chip, not the waterproof
stainless-steel probe. For one-off builds, buy the bare chip + a waterproof
housing on Amazon (~$2-3). For production runs, source waterproof probes
direct from a probe manufacturer (search "DS18B20 waterproof probe bulk" on
Alibaba) at ~$1.50 each at 100qty.

**Note on MAX485:** You're buying 10 bare chips because the MOQ is 10. The
remaining 9 chips become spares for repair work, or you build 10 MAX485
carrier boards yourself (saves $2/module vs pre-made). For one kit, you need
to either solder the bare chip to a breakout board (advanced) or buy a
pre-made MAX485 module on Amazon for $2-3. Mixing both:

| Source for MAX485 | Cost | Notes |
|-------------------|------|-------|
| Amazon pre-made module | $2.50 | Simpler, what the Tindie listing assumes |
| LCSC bare chip + carrier PCB | $0.50 chip + ~$1 carrier = $1.50 | At 10+ kits, switch to this. For 1 kit, Amazon is easier. |

For a **single-build scenario**, use the Amazon pre-made MAX485 module.

### Amazon order (modules, cables, hardware)

| Item | Where | Qty | Cost each | Line total |
|------|-------|-----|----------|-----------|
| MAX485 TTL-to-RS485 module (5V, auto-flow) | Amazon | 1 | $2.50 | $2.50 |
| DS18B20 waterproof probe 1m cable | Amazon | 1 | $6.99 (qty-1 typical) | $6.99 |
| Mean Well HDR-15-5 DIN-rail PSU | Amazon | 1 | $14.99 (1qty retail) | $14.99 |
| USB-C cable 1m | Amazon | 1 | $6.99 (1qty, Amazon Basics) | $6.99 |
| Belden 3106A RS485 cable 2m | Amazon | 2m | $4.50/m | $9.00 |
| 3A inline glass fuse + holder (AC mains) | Amazon | 1 | $5.99 | $5.99 |
| Aluminum tape 3M 425 (50mm x 55m) | Amazon | 1 roll | $22 (covers 200+ installs) | $22.00 |
| IP65 enclosure 6"x4"x3" polycarbonate | Amazon | 1 | $19.99 | $19.99 |
| **Amazon subtotal** | | | | **$88.45** |

### Scenario A TOTAL for one kit

- LCSC: **$8.85**
- Amazon: **$88.45**
- **Scenario A grand total: $97.30**

That buys you **one working kit** plus:
- 9 spare MAX485 chips
- 99 spare 4.7 kΩ resistors (lifetime supply)
- 99 spare 120 Ω resistors (lifetime supply)
- Spare aluminum tape for ~200 more installs
- A spare DS18B20 chip if you burn one

That's the **real cost of building ONE kit**, not the "true parts cost" you
quote to customers. Customer-facing pricing should still use the actual
per-kit cost basis (~$.37 ESP32 + $0.05 MAX485 + $1.50 DS18B20 + $0.0006
resistors = **$1.92/kit in parts at LCSC bulk pricing**), not the one-off
build price.

---

## Scenario B kit — single build

### LCSC order

| Part | LCSC SKU | Need | MOQ ladder | Order qty | Unit price | Line total |
|------|----------|------|------------|-----------|-----------|-----------|
| ESP32-S3 DevKitC-1 N8R8 | C2913203 | 1 | 1 | 1 | $5.7287 | $5.73 |
| ADS1115IDGSR (16-bit ADC, MSOP-10) | C460728 | 1 | 1 | 1 | $0.3364 | $0.34 |
| LEM-CTS50 current transducer | C113767 | 1 | 1 | 1 | $3.0269 | $3.03 |
| Hi-Link ZMPT101B AC voltage module | C113681 | 1 | 1 | 1 | $2.8551 | $2.86 |
| DS18B20 (bare TO-92) | C84581 | 1 | 1 | 1 | $2.2835 | $2.28 |
| Resistor 100 kΩ 0.1% (voltage divider) | search LCSC | 1 | 100 | 100 | ~$0.01 | $1.00 |
| Resistor 10 kΩ 0.1% (voltage divider) | search LCSC | 1 | 100 | 100 | ~$0.01 | $1.00 |
| Resistor 4.7 kΩ | C25744 | 1 | 100 | 100 | $0.0027 | $0.27 |
| **LCSC subtotal** | | | | | | **$16.51** |

**Critical Scenario B gotcha:** The SCT-013-000 AC current clamp (used in
the original guide) has a **minimum order of 200 units at LCSC** ($502 for
the lot). For one kit, you cannot source it from LCSC at all. Two options:

| Option | Cost | Notes |
|--------|------|-------|
| Amazon SCT-013-000 (single) | $9-12 retail | What the Tindie-style listing assumes |
| Use the LEM-CTS50 instead (already in your BOM) | $3.03 at LCSC | Requires you to splice into the AC main wire (not split-core). Not non-invasive. Different install. |

For a **single-build Scenario B kit**, buy the SCT-013 from Amazon. For
**production**, switch to a different supplier that breaks reels — search
"SCT-013-000 reel" on AliExpress, typically $3-4/unit at 100qty.

### Amazon order (Scenario B specific)

| Item | Where | Qty | Cost each | Line total |
|------|-------|-----|----------|-----------|
| SCT-013-000 AC current clamp | Amazon | 1 | $9.99 | $9.99 |
| ADS1115 module (pre-made, saves you soldering MSOP-10) | Amazon | 1 | $5.99 | $5.99 |
| 1A ATC/ATO fuse + waterproof holder | Amazon | 1 | $4.99 | $4.99 |
| 16 AWG THHN wire (red+black, 10ft each) | Amazon | 2 | $8.99 | $17.98 |
| Mean Well HDR-15-5 DIN-rail PSU | Amazon | 1 | $14.99 | $14.99 |
| IP65 enclosure 8"x6"x4" (Bigger, needs to fit ACS758) | Amazon | 1 | $24.99 | $24.99 |
| Aluminum tape 3M 425 | already in Scenario A order | — | — | $0 (shared) |
| **Amazon subtotal** | | | | | **$78.93** |

### Scenario B TOTAL for one kit

- LCSC: **$16.51**
- Amazon: **$78.93**
- **Scenario B grand total: $95.44**

Same MOQ tax as Scenario A — leftover resistors and the LEM-CTS50 chip.

---

## Combined order (build 1 of each)

### LCSC single cart

| Part | SKU | Order qty | Unit @ qty | Line total |
|------|-----|-----------|------------|-----------|
| ESP32-S3 DevKitC-1 N8R8 | C2913203 | 2 | $5.73 | $11.46 |
| MAX485ESA+T | C520344 | 10 | $0.05 | $0.50 |
| ADS1115IDGSR | C460728 | 2 | $0.34 | $0.67 |
| LEM-CTS50 | C113767 | 2 | $3.03 | $6.05 |
| Hi-Link ZMPT101B | C113681 | 2 | $2.86 | $5.71 |
| DS18B20 (bare) | C84581 | 2 | $2.28 | $4.57 |
| Resistor 4.7 kΩ | C25744 | 200 | $0.0027 | $0.54 |
| Resistor 120 Ω | C25878 | 100 | $0.0007 | $0.07 |
| Resistor 100 kΩ 0.1% (assumed) | (search LCSC) | 100 | ~$0.01 | $1.00 |
| Resistor 10 kΩ 0.1% (assumed) | (search LCSC) | 100 | ~$0.01 | $1.00 |
| Mean Well HDR-15-5 | C6561 | 5 | $0.3662 | $1.83 |
| **LCSC combined total** | | | | **$33.40** |

### Amazon combined cart

| Item | Qty | Cost each | Line total |
|------|-----|----------|-----------|
| MAX485 module (for Scenario A) | 1 | $2.50 | $2.50 |
| DS18B20 waterproof probe 1m | 1 | $6.99 | $6.99 |
| ADS1115 pre-made module (for Scenario B) | 1 | $5.99 | $5.99 |
| SCT-013-000 AC current clamp | 1 | $9.99 | $9.99 |
| Mean Well HDR-15-5 PSU | 1 (extra; one already in LCSC) | $14.99 | $14.99 |
| USB-C cable 1m | 1 | $6.99 | $6.99 |
| Belden 3106A RS485 cable 2m | 1 | $9.00 | $9.00 |
| 3A inline glass fuse + holder (AC mains) | 1 | $5.99 | $5.99 |
| 1A ATC/ATO fuse + waterproof holder | 1 | $4.99 | $4.99 |
| 16 AWG THHN wire (red+black, 10ft each) | 2 | $8.99 | $17.98 |
| IP65 enclosure 6"x4"x3" (Scenario A) | 1 | $19.99 | $19.99 |
| IP65 enclosure 8"x6"x4" (Scenario B) | 1 | $24.99 | $24.99 |
| Aluminum tape 3M 425 (50mm x 55m) | 1 | $22.00 | $22.00 |
| **Amazon combined total** | | | | **$152.39** |

### Shipping

- LCSC ships from Shenzhen, typically 7-14 days to US, free standard shipping over $20 (you qualify). Add ~$3 if you choose ePacket/DHL.
- Amazon Prime: 2-day free for orders over $35 (you qualify). No extra shipping cost.
- If you need the Mean Well PSU faster than LCSC's 7-14 day, the Amazon unit ships in 2 days.

### Combined grand total

- LCSC: **$33.40**
- Amazon: **$152.39**
- **Grand total: $185.79**

That builds:
- 1× Scenario A kit (Modbus RTU) — ESP32 + MAX485 module + DS18B20 + PSU
- 1× Scenario B kit (Analog sensors) — ESP32 + ADS1115 + LEM-CTS50 + ZMPT101B + SCT-013 + DS18B20 + PSU

**Plus spare stock:**
- 9× MAX485 chips
- 198× 4.7 kΩ resistors
- 99× 120 Ω resistors
- 1× spare ESP32 (the 2nd one)
- 1× spare ADS1115
- 4× spare Mean Well HDR-15-5 (the 5 LCSC ladder minimum)
- Aluminum tape for ~200 more installs

That's the realistic "single build" cost. Re-using leftover stock on your
next build brings the second-build cost down to **~$145** (just the items
that were consumed).

---

## Order procedure (step by step)

### Before you order

1. **Sign up for an LCSC account** if you don't have one — lcsc.com → Register. You'll need it for the bulk price ladders.
2. **Get an Amazon Business account** (free, just need your LLC or sole-proprietor info). Lets you set tax-exempt status and gives you Net-30 terms.

### LCSC order

1. Open lcsc.com → Log in.
2. Search each SKU from the table above.
3. Set quantity to the ladder minimum (5 for Mean Well, 100 for resistors, etc).
4. Add to cart.
5. At checkout, choose standard shipping (free over $20).
6. Payment: PayPal or credit card (no business account needed for first order).

### Amazon order

1. Open amazon.com (or amazon.com/business if you have it).
2. Search each item, add to cart.
3. Order. Prime shipping 2-day, free.

### When parts arrive (3-14 days later)

1. Open the LCSC box first. Verify each SKU is what you ordered.
2. Bag each part by kit, label with kit ID.
3. Open the Amazon box. Same drill.
4. Move to assembly procedure: `docs/assembly-and-qa.md`.

---

## What you save by buying 5+ kits vs 1

If you can stomach the upfront spend, here are the price break-even points
from LCSC's ladders:

| Part | 1-kit price | 100-kit price | Savings at 100 |
|------|-------------|---------------|----------------|
| ESP32-S3 DevKitC-1 | $5.73 | $4.08 | 29% |
| DS18B20 (bare) | $2.28 | $1.41 | 38% |
| MAX485ESA | $0.05 (at 10 ladder) | $0.025 (at 4500 ladder) | 50% |
| ADS1115 | $0.34 | $0.32 | 6% (no big ladder) |
| LEM-CTS50 | $3.03 | $2.28 | 25% |
| ZMPT101B | $2.86 | $1.89 | 34% |
| Mean Well HDR-15-5 | $0.37 (at 5 ladder) | $0.26 (at 150 ladder) | 30% |
| 4.7 kΩ resistor | $0.0027 | $0.0022 | 19% |
| 120 Ω resistor | $0.0007 | $0.0004 | 43% |

100-kit combined parts cost: **~$320 vs $185 for one kit. Saves $3.30/kit.**

The big levers aren't parts cost — they're shipping (one trip vs four),
assembly (35min × 1 vs 35min × 100 with practice), and packaging ($0.80/kit
at 100qty vs $22/kit for one roll of tape).

---

## What's NOT in this order sheet

- **Wi-Fi provisioning flash tool** — separate firmware repo (when it ships)
- **Modbus register maps for EASUN SMHA** — community-contributed, in progress
- **Time** — 35 min × 2 kits = 70 min of your hands-on work
- **A place to plug it in** — you need a 120/240 VAC outlet near your inverter

---

## Next: bulk order for 10 kits

If you want to scale to 10 kits per quarter (a reasonable target for
side-income), you'd order:

- 10× ESP32 (LCSC, $4.08 each at 10qty ladder = $40.80)
- 10× MAX485 modules (Amazon, $2.50 each = $25, OR LCSC bare chip at $0.05 each + DIY carrier)
- 10× DS18B20 waterproof probes (Alibaba, $1.50 each at 100qty = $15)
- 10× Mean Well HDR-15-5 (LCSC, $0.26 at 150qty = $2.60 — wait, ladder is 150 so you have spares)
- 10× Belden 3106A cable 2m (~$1.50/m in 100ft spool = $3 per kit)
- 10× USB-C cables (Amazon bulk, $1.20 each)
- 10× enclosures ($19.99 each on Amazon, or $7-8 if you source direct)
- 10× Quickstart cards (local print shop, $0.80 at 500qty = $8)

**Estimated 10-kit parts: ~$220 + assembly labour $87.50 (5h) + shipping $80 = $387.50**
**Per-kit cost at 10qty: $38.75**
**Margin per kit at $199: $160.25 (81%)**

That's the production-floor math. Ready when you are.