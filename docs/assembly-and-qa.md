# Sunny Side Up — Assembly procedure + QA test plan

This document is the production floor playbook. Anyone with this doc, the
supplier list (`suppliers.md`), and a bench should be able to build and ship a
working kit in under 30 minutes.

**Estimated assembly time per kit:** 25 minutes (Scenario A)
**Estimated QA test time per kit:** 10 minutes (logged)
**Total per-kit time:** 35 minutes

---

## Tools required (one-time investment)

| Tool | Purpose | Source | Cost |
|------|---------|--------|------|
| Phillips #1 screwdriver | PSU + enclosure screws | Amazon | $6 |
| Wire stripper (22-24 AWG) | RS485 cable prep | Amazon | $15 |
| Ferrule crimper (small, ~24 AWG) | RS485 cable terminations | Amazon | $25 |
| Multimeter (any) | Continuity + 5V rail check | Amazon | $20 |
| USB-C cable + host laptop | Flashing + dashboard test | already have | — |
| Soldering iron (if doing SMT variants) | Discrete MAX485 module hookup | Amazon | $30 |
| Hot air rework (optional) | MAX485 chip replacement if damaged | Amazon | $40 |
| Anti-static mat + wrist strap | ESP32 protection | Amazon | $25 |
| **Total tool cost (one-time)** | | | **~$165** |

At 50 kits/year, the $165 tooling is amortized to ~$3.30/kit — still well
under your $114 margin.

---

## Assembly procedure — Scenario A (Modbus RTU)

### Stage 1: parts staging (3 min)

Lay out on anti-static mat, in order:
1. ESP32-S3 DevKitC-1
2. MAX485 module (5V, auto-flow)
3. DS18B20 probe
4. 4.7 kΩ resistor
5. 120 Ω resistor
6. Mean Well HDR-15-5 PSU
7. RS485 STP cable (2 m, pre-stripped)
8. USB-C cable
9. Quickstart card
10. ESD bag + box

Visual inspection: each part should be clean, no visible solder bridges, no
bent pins on the ESP32 header.

### Stage 2: ESP32 + MAX485 pre-wiring (10 min)

1. **Place ESP32-S3** on anti-static mat, USB-C connector facing out.
2. **Solder the 4.7 kΩ resistor** between ESP32 GPIO15 and the 3.3V rail
   (the DS18B20 data line pull-up). Pre-tin both pads, drop the resistor,
   reflow.
3. **Attach MAX485 module** to ESP32 with a 4-pin header strip:
   - MAX485 VCC → ESP32 5V
   - MAX485 GND → ESP32 GND
   - MAX485 RO → ESP32 GPIO16 (RXD2)
   - MAX485 DI → ESP32 GPIO17 (TXD2)
   - MAX485 DE + RE bridged → ESP32 GPIO4 (RTS)
4. **Inspect solder joints** under magnification if available. Cold joints
   (dull, grainy) → reflow.

If using a custom JLCPCB carrier board (at 250+ units): skip the
header-soldering, just drop the ESP32 into the socket and screw the MAX485
chip carrier. Time: 30 seconds instead of 10 minutes.

### Stage 3: RS485 cable prep (5 min)

1. **Strip 30 mm** of outer jacket from one end of the 2 m STP cable.
2. **Strip 5 mm** of insulation from each of the three inner conductors (A, B, shield drain).
3. **Crimp ferrules** on each (A=red, B=black, shield=drain). Colour coding
   matches the Quickstart card.
4. **Repeat** for the other end — same colour code.
5. **Continuity test** with multimeter: A-to-A, B-to-B, shield-to-shield.

### Stage 4: PSU wiring (3 min)

1. **Strip 10 mm** of insulation from each AC mains wire (live + neutral).
2. **Insert into Mean Well HDR-15-5** L and N terminals. Torque to spec.
3. **Strip 10 mm** of insulation from two DC output wires (V+, V-).
4. **Crimp ferrules** on DC output, insert into PSU +V and -V terminals.
5. **Continuity check**: AC input is open-circuit when PSU is unplugged.

### Stage 5: Final integration (3 min)

1. **Connect DC PSU output** to ESP32 5V/GND pins via 20 AWG hookup.
2. **Connect RS485 A/B from cable** to MAX485 A/B screw terminals.
3. **Stick DS18B20** to one PV panel backsheet using aluminum tape (not
   included; recommend 3M 425 aluminum foil tape).
4. **Connect DS18B20** to ESP32: red→3.3V, black→GND, yellow→GPIO15 (with
   the 4.7 kΩ pull-up already in place).
5. **Close enclosure** (if using one — not required for the dev/test path).

### Stage 6: bagging (1 min)

1. **Anti-static bag** the ESP32 + MAX485 + DS18B20 sub-assembly.
2. **Box** with: ESP32 bag, MAX485 module (if separate), DS18B20, PSU,
   RS485 cable, USB-C cable, Quickstart card.
3. **Label** the box with: serial number, assembly date, assembler initials.

---

## QA test procedure — Scenario A

Every kit gets tested before shipping. Log results in
`tests/qa-log.csv` with one row per kit.

### Pre-test setup (1 min)

1. Connect USB-C from kit's ESP32 to QA laptop.
2. Open serial monitor (Arduino IDE or `minicom -b 115200 -D /dev/ttyUSB0`).
3. Confirm ESP32 boots, prints "Sunny Side Up firmware v0.x.x" within 5
   seconds.

### Test 1: DS18B20 sensor detection (1 min)

In the serial console, you should see periodic log lines like:

```
[ds18b20] sensor found: 28-3ca...
[ds18b20] temp = 24.3 C
```

If no sensor found: check the 4.7 kΩ pull-up, check the wiring colours
match (red=3.3V, black=GND, yellow=GPIO15).

Pass criteria: sensor detected, temperature reading within 5°C of ambient
(room temp).

### Test 2: MAX485 RS485 loopback (3 min)

**Without a real inverter attached**, use a wire to short A and B together
at the cable end. The firmware should detect the loopback and report
RS485 status = OK.

If loopback fails: swap A and B wires at the MAX485 terminal (this is
harmless and fixes 90% of RS485 wiring issues).

Pass criteria: RS485 OK in serial output.

### Test 3: Dashboard boot (2 min)

1. Disconnect USB-C.
2. Connect the Mean Well PSU to a 120 VAC outlet (use a fused power strip).
3. ESP32 should boot within 3 seconds.
4. Connect your laptop to the same network as the ESP32 (it serves a Wi-Fi
   AP if configured, or joins your existing Wi-Fi — see flashing step in
   Quickstart card).
5. Browse to `http://<esp32-ip>:3000`. You should see the Sunny Side Up
   dashboard with the "Local Mode" badge.

Pass criteria: dashboard loads, "Local Mode" badge visible, no console
errors in browser DevTools.

### Test 4: Seed sample data (2 min)

1. Click "Seed Sample Data" in the dashboard.
2. Verify charts populate within 5 seconds.
3. Verify chart shows realistic numbers (positive watts, efficiency 90-98%).

Pass criteria: charts populate, numbers look sensible.

### Test 5: AI report (1 min)

If the QA environment has `GEMINI_API_KEY` set, click "Run AI Analysis".
Verify the Gemini response appears within 30 seconds.

Pass criteria: report appears, contains all 4 sections (Executive Summary,
Efficiency Diagnostic, Anomalies, Recommendations).

If no API key in QA: skip this test. Note "AI: not tested" in the QA log.

### Test 6: Thermal soak (1 min)

Plug the kit into a fused outlet and let it run for 60 seconds. Touch the
Mean Well PSU case and the ESP32 — both should be warm but not hot to the
touch (>50°C = concern).

Pass criteria: PSU case <50°C, ESP32 <45°C.

### Test 7: Power cycle (1 min)

Unplug AC. Wait 5 seconds. Plug back in. Kit should reboot to dashboard
within 10 seconds.

Pass criteria: clean reboot, dashboard reachable again.

### QA log entry

For each kit, append a CSV row to `tests/qa-log.csv`:

```csv
serial,date,assembler,test1_ds18b20,test2_rs485,test3_dashboard,test4_seed,test5_ai,test6_thermal,test7_powercycle,notes
SSU-2026-07-13-001,2026-07-13,CMP,PASS,PASS,PASS,PASS,SKIP,PASS,PASS,first unit
SSU-2026-07-13-002,2026-07-13,CMP,PASS,PASS,PASS,PASS,PASS,PASS,PASS,
```

Any FAIL means the kit gets reworked before shipping.

---

## Rework procedures

### Symptom: DS18B20 not detected

1. Power off.
2. Verify 4.7 kΩ resistor is between GPIO15 and 3.3V. Use multimeter
   continuity mode — should beep.
3. Verify wire colours: DS18B20 red=3.3V, black=GND, yellow=GPIO15.
4. Try a different DS18B20 probe (you'll have spares).
5. If still failing, replace the ESP32 (the GPIO15 driver may be damaged).

### Symptom: RS485 loopback fails

1. Power off.
2. Verify A and B are shorted at the cable end (continuity check).
3. Swap A and B at the MAX485 terminal. Retry.
4. Verify MAX485 module has 5V on VCC.
5. Replace MAX485 module with a spare.

### Symptom: Dashboard won't load

1. Verify Mean Well PSU output is 5V (multimeter on +V and -V).
2. Verify ESP32 LED is on (any colour).
3. Connect USB-C, check serial output for boot errors.
4. If ESP32 is dead, swap with a spare.

### Symptom: AI analysis fails

Not a hardware defect. Customer can fix by adding their own
`GEMINI_API_KEY`. Note "AI: customer-supplied key required" in the Quickstart
card.

---

## Packaging

Per-kit:
- Anti-static bag for the ESP32 + MAX485 sub-assembly
- Bubble wrap around the Mean Well PSU (the heaviest item)
- Cardboard box, ~8"×6"×3", labeled with:
  - Sunny Side Up logo
  - Serial number (matches QA log)
  - Assembly date
  - "Contains Lithium Battery: No" (the DS18B20 doesn't have one, but it's
    a common question for international shipping)
- Quickstart card on top
- Tape closed, ready for shipping label

---

## What's NOT in scope for this doc

- Wi-Fi provisioning of the ESP32 (handled by the Quickstart card and the
  flash script in the firmware repo, when that ships)
- Enclosure design (current kit ships bare-board; enclosure is a
  customer-side concern, listed as "not included" in the Tindie listing)
- The actual firmware binary (separate repo, separate doc)