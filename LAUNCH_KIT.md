# Cito's Sunny Side Up — Product Launch Kit

## 1. Product Listing (Tindie / Etsy / eBay / Shopify)

**Title:**
> Cito's Sunny Side Up — Plug-and-Play Wi-Fi Monitor & Remote Settings Dongle for PowMr / SRNE Hybrid Solar Inverters (No Cloud, No Subscription)

**Suggested Price:** **$59 – $69** (BOM ~$14 → ~$45–$55 gross profit per unit)

**Short Pitch:**
Ditch the slow, cloud-locked Chinese inverter Wi-Fi app. **Sunny Side Up** is a pre-flashed ESP32-S3 USB-OTG Wi-Fi dongle that plugs straight into your PowMr / SRNE hybrid inverter's USB port and gives you an instant, 100% local live dashboard, persistent kWh tracking, offline buffering, and remote Modbus settings — with **zero cloud dependency and zero monthly fees**.

**Key Features:**
- **Instant Built-In Dashboard (`192.168.4.1`):** Works straight out of the box on its own Wi-Fi hotspot (`SunnySideUp-ESP32`) or your home Wi-Fi — live Solar PV, Inverter AC, Battery SoC/Voltage/Current, Mains Grid V/Hz, Heatsink & MPPT Temps, and a real-time sparkline graph.
- **Full Desktop & Web Dashboard Included:** Pair with the free open-source Sunny Side Up web app for 5 live charts, persistent PV / Inverter / Mains / Battery kWh tracking, and a built-in Data Analyst correlation engine.
- **Remote Inverter Settings over Wi-Fi:** Change Output Source Priority (SOL/UTI/SBU), Charger Priority, Max Charge Currents, and Battery Protection Voltages right from your browser.
- **2 MB Offline Buffer:** Never lose data when your router or computer reboots — automatically syncs buffered logs on reconnect.
- **Open-Source & Local-First:** Clean JSON REST API (`/api/status`, `/api/latest`) ready for Home Assistant, Helios Grid, or custom automations.

**Confirmed Compatibility:**
- PowMr LMV3K24V-H (24V 3000W / 80A MPPT / 120VAC)
- SRNE HF / HYP series & rebranded PowMr hybrid inverters using standard CH340 USB-B Modbus RTU (9600 8N1)

---

## 2. Unit Economics (BOM)
| Item | Est. Cost |
| :--- | :--- |
| ESP32-S3-N16R8 Dev Board (16MB Flash / 8MB PSRAM) | $6.50 |
| USB-C OTG Adapter + USB-A-to-B Cable | $3.50 |
| 3D-Printed Snap-Fit Enclosure | $2.00 |
| Packaging & Shipping Mailer | $2.00 |
| **Total BOM** | **~$14.00** |
| **Retail Price ($59)** | **~$45.00 gross margin** |

---

## 3. Ready-to-Post Community Pitch (`r/SolarDIY` & PowMr Facebook Groups)

> **I got tired of the stock PowMr Wi-Fi app, so I built a $15 ESP32-S3 USB-OTG Wi-Fi monitor with a built-in local dashboard (no cloud, no subscription)**
>
> Plugs straight into the PowMr LMV3K24V-H's USB-B port and streams live PV, Battery SoC/V/A, Mains Grid V/Hz, DC Bus, Heatsink/MPPT temps, and persistent kWh counters over Wi-Fi.
>
> - Built-in **Mini Sunny Side Up** dashboard right on the ESP32-S3 (`192.168.4.1`) with live sparkline graphs
> - Full web dashboard with 5 real-time charts, cross-signal Data Analyst correlations, and remote Modbus settings (SBU/UTI/SOL, charge currents, battery cutoffs)
> - 2 MB LittleFS offline buffer so it keeps logging even when your PC/router is off
>
> Code is open-source on GitHub: `https://github.com/pitcockchris79/Cito-s-Sunny-Side-Up`
>
> If anyone wants a pre-flashed, plug-and-play ESP32-S3 unit in a 3D-printed case so you don't have to mess with PlatformIO or soldering, drop a comment or DM — thinking of putting a small batch up on Tindie/Etsy!
