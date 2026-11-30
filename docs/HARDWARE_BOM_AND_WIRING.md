# Sunny Side Up — Production Hardware BOM, Isolation Architecture & Inverter Pinout Matrix

> **One Universal Firmware (`firmware/esp32s3_powmr_wifi/`), Three Hardware Configurations.**
> Every unit uses a pre-certified **Espressif ESP32-S3-WROOM-1** module (FCC ID `2AC7Z-ESPS3WROOM1`) so small-batch sales remain modular-certified without custom RF re-certification.

---

## 1. Hardware Variants & Which Inverter Uses Which

| Variant | Target Inverters | Physical Port on Inverter | Isolation Required? | Est. BOM (Qty 10–25) |
|---|---|---|---|---|
| **A. USB-OTG Bridge** | PowMr LMV3K24V-H / HVM, SRNE (USB-B), Voltronic/Axpert (USB-B), Growatt SPF (USB-B) | USB Type-B (internal CH340/USB-serial) | Inverter USB port is typically isolated internally; power ESP32 from clean 5V USB supply | **~$13–$17** |
| **B. Isolated RS-485 Bridge** *(Recommended Universal SKU)* | EG4 6000XP / 18kPV / FlexBOSS, LuxPower, Deye / Sol-Ark / SunSynk, SRNE/PowMr RJ45, Growatt RS-485 | RJ45 or 2-pin/3-pin RS-485 (`A+`, `B-`, `GND`) | **YES — Mandatory.** Inverter RS-485 GND is frequently non-earth-referenced / floating. | **~$19–$26** |
| **C. Isolated RS-232 / VE.Direct Bridge** | Voltronic/Axpert RJ45 (RS-232), Victron SmartSolar / SmartShunt (4-pin JST-PH VE.Direct) | RJ45 (RS-232) or 4-pin JST-PH 2.0mm (3.3V/5V UART) | **YES — Mandatory** for VE.Direct (Victron GND ≠ USB GND) and recommended for RS-232. | **~$18–$24** |

---

## 2. Complete Bill of Materials (BOM)

### Core Platform (Shared by All Variants)

| Ref | Component | Spec / Part Number | Qty | Est. Unit (Qty 25) | Notes |
|---|---|---|---|---|---|
| U1 | **ESP32-S3-N16R8 DevKitC-1** (or custom carrier with **ESP32-S3-WROOM-1-N16R8**) | Pre-certified Espressif module, 16MB Flash, 8MB PSRAM, dual USB-C (UART + USB-OTG) | 1 | $6.50 | FCC/CE pre-certified module. Use `GPIO17` (TX2) and `GPIO18` (RX2) for UART2. |
| J1 | **Programming / Test Header** | 4-pin 2.54mm header or pogo pads (`3V3`, `GND`, `TX2/IO17`, `RX2/IO18`) | 1 | $0.15 | Enables 10-second bench flash + hardware loopback QA test before shipping. |
| ENC1 | **Enclosure** | ABS DIN-rail / snap-fit case (~72×45×22 mm) or 3D-printed PETG-CF | 1 | $2.50 | Flame-retardant UL94 V-0 ABS recommended for electrical panel proximity. |
| PWR1 | **5V 1A–2A USB-C Power Supply** | UL/ETL-listed 5V USB-C wall adapter + 1m USB-C cable | 1 | $3.50 | Clean isolated SMPS prevents common-mode noise on comms. |

### Variant A Add-Ons — USB-OTG Bridge (PowMr / SRNE / USB-B Inverters)

| Ref | Component | Spec / Part Number | Qty | Est. Unit (Qty 25) | Notes |
|---|---|---|---|---|---|
| CBL-A | **USB-C OTG to USB-B Cable** | 1m–1.5m shielded USB-C (male, OTG host) to USB Type-B (male) | 1 | $2.20 | Plugs directly into ESP32-S3 `USB` (OTG) port and inverter USB-B port. |

### Variant B Add-Ons — Isolated RS-485 Bridge (Universal Industrial Grade)

> **Critical EE Safeguards (Inverter-Adjacent RS-485):**
> 1. **Galvanic Isolation (≥ 2.5 kVrms):** Separates ESP32/USB ground from floating inverter RS-485 ground.
> 2. **TVS Surge Protection on A/B:** Clamps switching transients and EFT bursts near high-power inverter stages.
> 3. **Selectable 120 Ω Termination & Fail-Safe Bias:** Prevents reflections on long runs and prevents idle-bus framing errors.

| Ref | Component | Spec / Part Number | Qty | Est. Unit (Qty 25) | Notes |
|---|---|---|---|---|---|
| U2 | **Isolated RS-485 Transceiver** | **CA-IS3082W** (or TI **ISO3082** / ADI **ADM2483**), 2.5–5 kVrms isolated, auto-direction or DE/RE | 1 | $2.40 | *Off-the-shelf option for Rev 1:* Pre-built **XY-K485 / Isolated UART-to-RS485 auto-direction module** (~$3.50) with integrated B0505S + TVS + 120Ω switch. |
| U3 | **Isolated DC-DC Converter** | **Mornsun B0505S-1WR3** (5V→5V, 1W, 1.5–3 kVrms isolation) | 1 | $1.30 | Powers isolated bus side of U2 cleanly (skip if using integrated module). |
| D1 | **RS-485 TVS Protection Array** | **Bourns CDSOT23-SM712** (or Littelfuse **SM712-02HTG**, +12V/-7V asymmetric RS-485 TVS) | 1 | $0.35 | Place directly at the A/B connector pins before series resistors. |
| R1, R2 | **Current-Limiting / PTC Series Protection** | 10 Ω pulse-resistant resistors or 100 mA PPTC fuses on A and B | 2 | $0.20 | Protects transceiver if customer miswires 24V/48V to A/B. |
| SW1 / JP1 | **120 Ω Termination + Fail-Safe Bias Jumper** | 120 Ω (1/4W) across A–B via DIP switch/jumper + 560 Ω–680 Ω pull-up (A→ISO_5V) & pull-down (B→ISO_GND) | 1 set | $0.30 | Default OFF for short (<5m) stub cables, ON for end-of-line bus runs. |
| J2 | **3-Pin Pluggable Screw Terminal + RJ45 Breakout** | 3.81mm 3-pin Phoenix-style terminal (`A+`, `B-`, `ISO_GND`) + labelled RJ45 pigtail | 1 | $1.40 | Eliminates RJ45 pinout confusion — customer selects or snaps in the labelled inverter cable. |

### Variant C Add-Ons — Isolated RS-232 & Victron VE.Direct

| Ref | Component | Spec / Part Number | Qty | Est. Unit (Qty 25) | Notes |
|---|---|---|---|---|---|
| U4 | **Digital Isolator** | **CA-IS3020S** or **ADuM1201** (2-ch, 2.5 kVrms) + **B0505S-1WR3** | 1 | $2.20 | Isolates UART2 TX/RX (`GPIO17`/`GPIO18`) for VE.Direct or RS-232. |
| U5 | **RS-232 Level Shifter** *(Voltronic RJ45 only)* | **MAX3232ESE** + 4× 0.1 µF caps + ESD diodes | 1 | $0.90 | Required only for RS-232 RJ45 Voltronic/Axpert models (2400 8N1). |
| CBL-V | **VE.Direct Cable** *(Victron only)* | 4-pin **JST-PH 2.0mm** (`GND`, `RX`, `TX`, `VCC` — do NOT tie `VCC` to ESP32 3V3 directly) | 1 | $1.50 | 19200 8N1 text protocol; power isolator's field side from Victron `VCC` (if 3.3V/5V compatible) or B0505S. |

---

## 3. Inverter RJ45 / Connector Pinout Matrix (T568B Pin Numbering: 1 → 8)

> **Warning:** Never plug a standard Ethernet patch cable directly into a non-matching inverter port without verifying pinout — several inverters carry **+12V or +5V** on unused pins!

| Inverter Family | Protocol ID | Baud / Format | Port Type | RS-485 A (+) / TX | RS-485 B (-) / RX | GND | Notes / Caution |
|---|---|---|---|---|---|---|---|
| **PowMr LMV3K24V-H / HVM** | `powmr_srne` | `9600 8N1` | USB Type-B *(or RJ45 RS-485)* | USB-B (CH340) / RJ45 Pin **7** (or **1** on some HVM) | USB-B / RJ45 Pin **8** (or **2**) | RJ45 Pin **6** | **Verified live on USB-B.** Always check your specific PowMr manual for RJ45 pinout. |
| **SRNE HF / ASF Series** | `powmr_srne` | `9600 8N1` | RJ45 (RS-485) | Pin **7** (B/A check) | Pin **8** | Pin **6** | Pins 1–2 often carry +5V/+12V for Wi-Fi dongle — **do not short**. |
| **Voltronic / Axpert / MPP / EG4 3000EHV** | `voltronic_qpigs` | `2400 8N1` | USB-B or RJ45 (RS-232) | RJ45 Pin **1** (TXD) | RJ45 Pin **2** (RXD) | RJ45 Pin **8** | **RS-232 (±12V levels)** on RJ45, NOT RS-485! Requires MAX3232 or USB-B. |
| **EG4 6000XP / 18kPV / FlexBOSS21 / LuxPower** | `luxpower_eg4` | `19200 8N1` | RJ45 (`RS485` / `INV-485`) | Pin **4** (`485A` / B+) | Pin **3** (`485B` / A-) | Pin **1/2** or **8** | Use `RS485` port (not `CAN` BMS port). Isolated RS-485 required. |
| **Deye / Sol-Ark / SunSynk** | `deye_solark` | `9600 8N1` | RJ45 (`MODBUS` / `RS485`) | Pin **7** & **2** (`485A`) | Pin **8** & **1** (`485B`) | Pin **3/6** | Pinout on `MODBUS` port; keep `BMS` port dedicated to battery CAN/485. |
| **Growatt SPF 3000TL / 5000ES** | `growatt_modbus` | `9600 8N1` | USB-B or RJ45 (`RS485`) | Pin **1** (`485A`) | Pin **2** (`485B`) | Pin **3/6** | USB-B uses CH340/CP2102; RJ45 uses Modbus FC `0x04`. |
| **Victron SmartSolar / SmartShunt** | `victron_vedirect` | `19200 8N1` | 4-pin JST-PH 2.0mm | Pin **3** (TX from Victron) | Pin **2** (RX to Victron) | Pin **1** (GND) | Pin **4** is VCC; **galvanic isolation mandatory**. |

---

## 4. Tindie Small-Batch Pricing & Margin Sanity Check ($75 Target SKU)

| Cost Line | Variant A (USB-OTG) | Variant B (Isolated RS-485) |
|---|---|---|
| Core ESP32-S3 + Enclosure + 5V PSU + Cable | $14.85 | $14.85 |
| Isolated RS-485 + TVS + Screw Terminal + Labelled Cable | — | $7.15 |
| Printed Quick-Start Card + Static Bag + Box | $2.50 | $2.50 |
| **Total COGS** | **~$17.35** | **~$24.50** |
| Tindie + Stripe Fees (~8% on $75) | ~$6.00 | ~$6.00 |
| **Gross Margin before labor/shipping** | **~$51.65 (~69%)** | **~$44.50 (~59%)** |

---

## 5. Pre-Ship Factory Flash & Loopback QA Procedure

Every board is tested before sealing the box using [`scripts/factory_qa.py`](../scripts/factory_qa.py):

1. **Loopback Fixture:** Jumper `GPIO17` (TX2) ↔ `GPIO18` (RX2) on the test header (or attach a loopback plug across the isolated RS-485 / RS-232 output to verify the isolator & transceiver end-to-end).
2. **Run QA Script:**
   ```bash
   python3 scripts/factory_qa.py --port /dev/ttyACM0 --variant rs485 --serial SSU-2026-0001
   ```
3. **Automated Checks Verified:**
   - PlatformIO firmware flash (`firmware.bin`)
   - LittleFS mount + write/read/delete integrity
   - NVS (`Preferences`) read/write integrity
   - Wi-Fi AP (`SunnySideUp-ESP32`) active + MAC address recorded
   - USB-OTG Host controller initialized
   - Hardware UART2 TX↔RX loopback verified at **2400**, **9600**, and **19200** baud
   - Appends a timestamped `PASS/FAIL` row to `qa_log.csv`
