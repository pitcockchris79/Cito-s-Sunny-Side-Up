# Sunny Side Up — Monetisation

> Practical income angles for the local-first solar inverter logger. All numbers USD. Last updated 2026-07-15.

---

## The market (one paragraph)

Roughly **4.4 million US homes** have rooftop solar. The vast majority are using the inverter's built-in LCD or a vendor cloud portal (Enphase, SolarEdge, Tesla). The people who hate their vendor portal — privacy, latency, monthly fees, vendor lock-in, dead-after-acquisition solar gear — are the buyer for Sunny Side Up. This is a small, technical, DIY-adjacent audience. They search for "self-hosted solar monitoring," "Modbus ESP32," "open source solar logger." They are willing to spend real money to get off the cloud.

---

## Income tiers

### Tier 1 — Tindie / Etsy: pre-flashed ESP32-S3 logger kit

**The product:** An ESP32-S3-DevKitC-1 (N32R8) flashed with `firmware/esp32_logger`, a ZMPT101B + SCT-013-30A + DS18B20 sensor bundle, a 3D-printed enclosure, a USB-C cable, and a one-page setup card with QR code linking to the Sunny Side Up GitHub + a YouTube video.

**What you sell:** The kit + 30 minutes of "I'll help you get it on your network" remote support (Zoom/TeamViewer).

**Pricing:**
- **Hardware cost:** ~$35 per kit (ESP32-S3 $11, sensors $8, enclosure $5, misc $4, USB-C cable $2, PCB if you do one $5)
- **Sell price:** $99–149
- **Margin:** $60–110 per kit
- **Effort:** 30 minutes assembly + 30 minutes support per customer

**Volume assumptions:** Realistic 5–15 kits/month for a solo operator who markets on Hacker News, Reddit r/solar, r/homeassistant, /r/esp32, Tindie SEO. 100+ kits/month is possible if you land a single YouTube video over 100k views.

**Tools you need:**
- Tindie shop (5% commission) or Etsy (cheaper to start, harder SEO)
- A 3D printer ($200 Bambu A1 mini pays for itself in 5 kits)
- A soldering iron + flux + lead-free solder ($50 total)
- A YouTube channel for the setup walkthrough

**Risks:**
- Wi-Fi credential capture UX must be bulletproof — most users fail at first boot
- 30A CTs are directional; if the user installs backwards, the numbers lie silently. Include a polarity check video.
- 5V from USB on long cable runs causes brownouts. Recommend 12V→5V buck + barrel jack.

---

### Tier 2 — Turnkey install + local-only SaaS

**The product:** Drive to a customer's house. Install the ESP32 logger on their existing solar install (or new install if they don't have one). Set up Sunny Side Up on a Raspberry Pi 5 ($80) inside their network. Hand off with admin training. Charge monthly for OTA updates + remote monitoring.

**Pricing:**
- **Install fee:** $500–1500 per site (depending on panel count, attic access, panel-side wiring, inverter model)
  - Single-string grid-tie (easy): $500
  - Multi-string with DC isolators (medium): $800–1000
  - Off-grid with battery bank (hard): $1200–1500
- **Monthly SaaS:** $15/mo/site for OTA updates, alerts, optional Gemini-powered diagnostics
- **Annual contract (optional):** $150/yr with 2 free on-site visits

**What you provide:**
- 90-min install (driving time billed separately at $0.67/mile round trip)
- 1-hour training session with the homeowner
- Sunny Side Up Pi + ESP32 + sensors + enclosure
- 12 months of bug-fix + feature updates (via OTA + GitHub Releases)
- Phone/email support, business-hours response

**Volume assumptions:** A solo operator can do 1 install per weekday in a 50-mile radius. Realistically 2–4 installs/week during summer (peak install season). $60k–240k/year gross if you sustain 3 installs/week at $1000 + $15/mo.

**What you need:**
- Liability insurance ($1M minimum; ~$1200/yr)
- NABCEP PV Installation Professional certification (~$2000, 40 hr study, pays for itself in 2 jobs)
- A California C-10 or state equivalent electrical license OR partner with one
- A NESC-compliant multimeter + clamp meter + insulation tester + torque wrench
- Working at heights training (OSHA 1910.269)

**Risks:**
- The big one: **working with energized DC up to 600V from a rooftop array is lethal.** One wrong move kills you. Never work alone on a roof. Never work on a live string. Always lock-out/tag-out before touching conductors.
- Permits: most jurisdictions require electrical permits for new circuits. Factor in $100–400 per install.
- Liability: if your logger wiring causes a fire, you own it. Carry insurance AND follow code.

---

### Tier 3 — White-label SaaS for installer crews

**The product:** Hosted Sunny Side Up multi-tenant (you'd fork the current single-tenant backend). Each installer crew gets a tenant. They onboard their customers; you bill the installer $5/site/mo + $50/mo per crew for the management dashboard.

**Pricing:**
- **Installer subscription:** $50/mo per crew account
- **Per-site fee:** $5/mo (in addition to what the installer charges their customer)
- **Customer-facing dashboard:** white-labeled, in the installer's brand

**Volume assumptions:** This is B2B. Realistic 5–15 installer crews in year 1 if you have a YouTube channel + speak at 2 solar conferences. Each crew has 10–100 sites. $30k–250k/year gross.

**What you need:**
- Postgres + multi-tenant backend (rewrite from the current SQLite model)
- Stripe billing
- SOC 2 Type II (~$30k audit + 6 months of operational hardening)
- Real uptime SLA + on-call rotation
- A demo environment
- Sales pipeline: in-person at Intersolar / Solar Power International / NABCEP conferences

**Risks:**
- You are now on the hook for uptime. Single-tenant SQLite is forgiving; multi-tenant Postgres is not.
- SOC 2 is a year-long process. Start before you need it.
- Hosting costs scale with sites. Plan to charge at least 3× your AWS bill to make margin.

---

## Recommended path (Chris's situation)

Given:
- You (Chris) have: a working v2 of the software, an off-grid solar install, a Raspberry-Pi-class server (your `kalikrazy1`), Kali Linux fluency, Modbus hardware on order (EASUN SMHA-4KW-U), no electrical license
- You're not a licensed electrician
- You have full-time job and limited weekends

**Don't quit your day job yet.** Sequence:

1. **Month 1:** Finish the v2 self-host, install on your own house. Make it work. Document everything. YouTube 2–3 videos: hardware unboxing, wiring, dashboard tour. Don't monetize yet.
2. **Month 2:** Sell 2–3 Tindie kits. See how the support load feels. Price at $99 + $50 for 30-min remote setup. Realistic gross: $300–450.
3. **Month 3:** Based on Tindie demand, decide if you want to chase the installer route. If yes: start the NABCEP PVIP certification process. If no: keep selling kits, raise price to $149 as you add value.
4. **Month 6:** Decision point. Either you're at $1k+/mo and want to grow (→ Tier 2), or you're at hobbyist pace and you keep it as a side gig.

**Realistic Year 1 income:** $3k–15k total. Almost all from kits. SaaS doesn't move the needle until you have 20+ sites, which requires being licensed + insured + on-call.

**Realistic Year 2 income:** $30k–80k if you go full installer-crew route. Hard work, real liability.

**Realistic Year 3 income:** $80k–200k if you've nailed the white-label SaaS + have 100+ sites under management.

These numbers assume you actually like doing installs, you have a tolerant spouse, and you don't blow a knee on a roof. YMMV.

---

## Hard "don't"

1. **Don't sell a kit without a working remote-setup story.** Half your customers will fail at Wi-Fi credential entry. Either ship a Bluetooth setup flow or accept that you'll do 30-min Zooms for every sale.
2. **Don't install on a roof without a partner and fall protection.** OSHA is unforgiving and so is gravity.
3. **Don't touch energized DC strings.** Even 48V can kill you under the right conditions. 600V from a 24V inverter string is lethal.
4. **Don't promise Gemini diagnostics.** It costs you $0.001–0.05 per call but your quota is 10/hour per user, and Chris's prepay is depleted (2026-07-15). Sell the dashboard + alerts first.
5. **Don't publish the GitHub repo publicly until you've scrubbed the Firebase API key from git history.** Use `git-filter-repo` + force-push + rotate the key at Google Cloud Console.
6. **Don't take on payment before you have a real product.** No Patreon. No "early access." Sell the kit, charge for the install, build a reputation.

---

## Tools you'd need to actually run this as a business

- **Stripe** — payment processing. 2.9% + $0.30 per charge. Set up a Connect account if you go B2B with installer crews.
- **Tindie** — handmade-electronics marketplace. ~5% commission. Better than Etsy for technical products.
- **QuickBooks Self-Employed** — $15/mo, auto-categorizes expenses, does quarterly tax estimates. Worth it from day 1.
- **A Google Workspace + a domain** — $7/mo. You need `support@sunny-side-up.com` for professionalism.
- **Liability insurance** — Hiscox or Next Insurance. $1M general liability for solar installers: ~$1200/yr. Non-trivial. Don't skip.
- **A NESC + NABCEP study guide** if you're going installer-route. ~$200.
- **A 3D printer** — Bambu A1 mini, $200. Print enclosures in PETG.
- **An oscilloscope** — Rigol DS1054Z, $350. Optional but invaluable for debugging sensor noise on site.

---

## Pricing cheat sheet

```
HARDWARE (kit):
  BoM:        $35
  Sell:       $99–149
  Margin:     $60–110 per kit

INSTALL (service):
  Standard:   $500–800
  Complex:    $1000–1500
  Travel:     $0.67/mi
  Recurring:  $15/mo/site (OTA + alerts)

SAAS (white-label):
  Crew fee:   $50/mo
  Site fee:   $5/mo
  Setup:      waived for first 3 crews
```

---

## One-line elevator pitch

> "Self-hosted solar monitoring. Your data stays on your Pi. No subscription, no cloud, no vendor lock-in. ESP32 logger + Modbus driver + React dashboard. $99 kit, $15/mo optional support."

---

Last updated 2026-07-15. Re-check before any major pricing change.