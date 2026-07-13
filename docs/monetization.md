# Sunny Side Up — Monetization plan

This document captures the revenue model for the project. It's the source of
truth when answering questions like "what tier do I sell X under" or "where
do I link Gumroad from".

## Tier structure (current as of 2026-07-13)

| # | Tier | Price | Channel | What you get |
|---|------|-------|---------|--------------|
| 1 | Open source | $0 | GitHub | Everything in this repo, MIT licensed. Self-compile or `npm install && npm run dev`. |
| 2 | Pre-flashed kit | $199 + shipping | Tindie | Physical hardware: ESP32 + MAX485 + DS18B20 + 5V PSU, fully assembled, tested, ready to wire. See [`tindie-listing.md`](./tindie-listing.md). |
| 3 | Desktop bundle | $29 | Gumroad | Pre-built Tauri installers (Windows / Mac / Linux) with code-signing certs included. Skips the `npm install && tauri build` step. |
| 4 | Patron (early access) | $5/mo or $50/yr | GitHub Sponsors | Multi-site fleet view (one dashboard, N inverters), priority issue responses, name in the README credits. |
| 5 | Commercial license | $499/yr | Direct email | Companies embedding Sunny Side Up in a product or service. Removes MIT's "no warranty" risk for their lawyers. Source-available, no modifications redistributed. |

## Where each tier is sold

| Channel | URL pattern | When to set up |
|---------|-------------|----------------|
| GitHub | this repo | ✅ already |
| Tindie | https://www.tindie.com/stores/pitcockchris79/ | ⏳ needs photos + seller profile |
| Gumroad | https://pitcockchris79.gumroad.com/ | ⏳ needs first Tauri build signed + packaged |
| GitHub Sponsors | https://github.com/sponsors/pitcockchris79 | ⏳ needs `.github/FUNDING.yml` |
| Commercial license | maintainer email | ⏳ needs a contact form / FAQ entry |

## Priority order (what to do first)

1. **Tindie listing.** Draft exists at `docs/tindie-listing.md`. Blocked on photos. $114 gross margin per kit is the highest-EV sale.
2. **GitHub Sponsors `.github/FUNDING.yml`.** 5-minute change. Recurring revenue baseline.
3. **Gumroad desktop bundle.** Needs the Tauri build pipeline working first. Not until you have Apple + Windows code-signing certs (~$170/yr combined).
4. **Patron early-access features.** Multi-site fleet view is the obvious one but it's a real engineering project (multi-tenant data model, separate auth).
5. **Commercial license.** Last because it's the most sales-cycle-heavy. Only pursue once 1-4 are stable.

## Pricing math

- **Kit ($199)**: cost basis $84.70 (parts $38.70 + assembly $25 + QA $10 + packaging $3 + US shipping $8). Margin 57%.
- **Desktop bundle ($29)**: cost basis ~$5 (Gumroad fee on $29 is ~$1.80 + GitHub Actions minutes for the build + storage on a CDN). Margin 83%.
- **Sponsor ($5/mo)**: cost basis $0. Margin 100%, minus payment processor fees (~3%).
- **Commercial ($499/yr)**: cost basis $0 + support time. Margin depends on how many hours of support per customer per year.

## Anti-goals (don't do these)

- **Don't add paid-only features to the open-source tier.** All features ship MIT. The paid tiers are convenience + hardware + commercial-license indemnification.
- **Don't put telemetry behind a paywall.** The whole project premise is "your data stays on your network." A "premium cloud dashboard" tier contradicts that.
- **Don't take ad money or affiliate links.** Solar inverter affiliate programs (Renogy, AIMS, etc.) are tempting but they erode trust in your hardware recommendations.
- **Don't white-label or rebrand.** The "Sunny Side Up" name + `pitcockchris79` GitHub identity is the brand. OEM deals are fine; OEM rebrands are not.

## Revenue projections (rough, first year)

| Source | Volume | Price | Annual |
|--------|--------|-------|--------|
| Tindie kits | 50 kits (conservative) | $114 margin | **$5,700** |
| Gumroad desktop bundles | 100 buyers | $24 margin | **$2,400** |
| GitHub Sponsors | 30 patrons | $60/yr avg | **$1,800** |
| Commercial licenses | 2 companies | $499/yr | **$998** |
| **Total** | | | **~$10,900** |

That's "phone-bill money", not "rent money". To get to rent money you'd need ~10× the volume, which requires (a) more time on marketing (Hacker News posts, r/solar, r/homeassistant, YouTube install videos), (b) lower kit cost basis (find cheaper PSU source), and (c) one viral moment. None of these require code changes — they require your time outside the repo.

## When to revisit this doc

- Every time a tier ships or its pricing changes
- Every quarter otherwise
- When a comparable project (e.g. ioBroker solar adapters, OpenEnergyMonitor) ships something that overlaps with one of our tiers