# PowMr POW-LVM3K-24V-H (SRNE HF-Series) — Service Manual Settings & Modbus Register Reference

This reference reproduces the complete **Setting Parameter Tables (`[00]`–`[62]`)**, **Battery Type Parameter Tables (Lead-Acid & Lithium)**, **Output & Charging Mode Descriptions**, and **SRNE Modbus RTU Register Cross-Reference** for the **PowMr POW-LVM3K-24V-H** (24V 3000W 120VAC 80A MPPT hybrid inverter).

---

## 1. Why Solar Isn't Being Utilized (Mains Starving Solar)

If your battery stays topped up by utility mains and solar never charges the battery during the day, check these **four settings** first:

| Setting # | Name | Factory Default | Problem with Default | Recommended Fix (24V LiFePO4 Max Solar) |
| :--- | :--- | :--- | :--- | :--- |
| **`[01]`** | Output Source Priority (`0xE204`) | `UTI` (`1`) | Keeps AC loads on Mains Bypass 24/7 (only switches to inverter if grid fails). | **`SBU` (`2`)** — Solar → Battery → Utility (or **`SOL` (`0`)** for daytime solar / night grid). |
| **`[06]`** | Charger Source Priority (`0xE20F`) | `SNU` (`2`) | Mains charges the battery whenever PV is absent (overnight), so the battery is already 100% full at sunrise! *(Even `CSO` charges from mains at night!)* | **`OSO` (`3`)** — **Only Solar** (disables mains battery charging completely so grid never tops up the battery). |
| **`[05]`** | Utility → Battery Setpoint (`0xE022`) | **`28.8V`** | **28.8V is higher than typical 24V LiFePO4 float/resting voltage (26.8–27.2V)!** Once the unit switches to Mains Bypass, it can get **stuck on mains forever** waiting for 28.8V. | **`26.8V`–`27.2V`** (below your `[09]` Boost voltage so solar recharge reliably switches back to inverter). |
| **`[04]`** | Battery → Utility Setpoint (`0xE01B`) | `21.8V` | Far too low for 24V LiFePO4 (~0% SoC, below BMS cutoff). | **`24.8V`–`25.2V`** (~20–30% SoC safe reserve before transferring loads to Mains Bypass). |

> **Bonus Tip — If you want to stay in `UTI` (UPS) mode:** Enable **`[34] = Lod`** (`0xE037 = 1`, Hybrid output function) + **`[06] = OSO`**. In `UTI` + `Lod`, PV charges the battery first and feeds surplus PV directly into your AC loads alongside Mains without exporting to the grid.

### Firmware Voltage Interlock Chain
SRNE / PowMr firmware enforces strict ordering on battery voltage thresholds. Violating this order causes the inverter to reject writes or silently clamp neighboring parameters:

```
[15] Discharge Limit  <  [12] Over-Discharge  <  [04] Batt→Utility  <  [14] Under-V Alarm
  ≤  [35] Under-V Recovery  ≤  [37] Full-Charge Recovery  ≤  [05] Utility→Batt
  ≤  [11] Float Charge  ≤  [09] Boost Charge  ≤  [17] Equalize  ≤  0xE006 Charge Limit  ≤  0xE005 Over-V Disconnect
```

---

## 2. Operation Modes (Manual pp. 17–18)

### Charging Modes — Setting `[06]` (`0xE20F`)
1. **PV Priority (`CSO` = 0):** PV charges the battery preferentially; Mains charges only when PV fails. During the day solar charges, **at night (no PV) it converts to Mains charging**.
2. **Mains Priority (`CUB` = 1):** Mains charges the battery preferentially. PV charging is activated **only when Mains fails**.
3. **Hybrid Charging (`SNU` = 2, Default):** PV MPPT has priority and Mains supplements when PV is insufficient. *Note: Simultaneous PV + Mains charging only occurs while in Mains Bypass; while inverting, only PV charges.*
4. **Only Solar (`OSO` = 3):** Only PV panels charge the battery — Mains battery charging is completely disabled. Most energy-efficient mode for solar utilization.

### Output Modes — Setting `[01]` (`0xE204`) & `[34]` (`0xE037`)
1. **PV Priority (`SOL` = 0):** Runs on PV/battery while solar is available; switches to Mains when PV fails or battery drops below `[04]`.
2. **Mains Priority (`UTI` = 1, Default):** Runs on Mains Bypass continuously; switches to inverter only if Mains fails (backup UPS behavior). Switching does not affect PV charging.
3. **Inverter Priority (`SBU` = 2):** Runs on Solar + Battery; switches to Mains only when battery voltage falls below `[04]` (or SOC < `[61]` with BMS), and switches back to inverter once battery rises above `[05]` (or SOC ≥ `[62]`). Cycles the battery to maximize solar usage.
4. **Mixed / Hybrid Function (`[34] = Lod`):** When battery is full (or unavailable) in `UTI` mode, PV charges battery first and surplus PV assists the AC load alongside Mains (no grid export).

---

## 3. Complete Setting Parameter Table (`[00]`–`[62]`, Manual pp. 23–31)

> **Front-panel navigation:** Press **SET** to enter/exit menu (`[00]` flashes). Use **UP/DOWN** to pick the setting #, press **ENT** to edit, **UP/DOWN** to adjust value, and **ENT** to confirm.
>
> **SRNE Modbus voltage scaling:** Battery voltages (`0xE005`–`0xE00E`, `0xE01B`, `0xE022`) are normalized to a **12V** reference at `0.1V/LSB`: `reg = round((V_bank / mult) * 10)` where `mult = 2` for 24V banks (`28.4V → 142`).

| No. | Description | Modbus Reg (Scale) | Default | Selectable Options & Manual Details |
| :---: | :--- | :--- | :--- | :--- |
| **`00`** | Exit setting menu | *(LCD only)* | `ESC` | **`[00] ESC`**: Exit the setup menu. |
| **`01`** | Output source priority | `0xE204` (`enum`) | `UTI` (`1`) | **`SOL` (`0`)**: PV priority; switches to Mains when PV fails or battery < `[04]`.<br>**`UTI` (`1`, default)**: Mains priority; switches to inverter only when Mains fails.<br>**`SBU` (`2`)**: Inverter priority (Solar → Battery → Utility); switches to Mains only when battery < `[04]`, back to inverter at `[05]`. |
| **`02`** | Output Frequency | `0xE209` (`×0.01 Hz`) | `60.0` (120V) | **`50.0`** (`5000`) / **`60.0`** (`6000`). Bypass self-adapts to grid frequency; sets off-grid output frequency. |
| **`03`** | AC Input Voltage Range | `0xE20B` (`enum`) | `UPS` (`1`) | **`APL` (`0`)**: Wide appliance AC input range (90–140V on 120V model).<br>**`UPS` (`1`, default)**: Tight UPS AC input range (90–140V, faster transfer). |
| **`04`** | Battery Power to Utility Setpoint | `0xE01B` (`12V×0.1V`) | `21.8V` | Range **`20V–26V`**. In `SOL`/`SBU`, switches output from Inverter to Mains when battery drops below `[04]`. Cannot exceed `[14]` on stock firmware interlock. |
| **`05`** | Utility to Battery Power Setpoint | `0xE022` (`12V×0.1V`) | `28.8V` | Range **`24V–30V`**. In `SOL`/`SBU`, switches output from Mains back to Inverter when battery exceeds `[05]`. Cannot be lower than `[04]` / `[35]`. |
| **`06`** | Charger source priority | `0xE20F` (`enum`) | `SNU` (`2`) | **`CSO` (`0`)**: PV priority charging; Mains starts when PV fails (including night).<br>**`CUB` (`1`)**: Mains priority charging; PV only starts when Mains fails.<br>**`SNU` (`2`, default)**: PV + Mains hybrid charging (PV priority, Mains supplements in bypass).<br>**`OSO` (`3`)**: Only PV charging — Mains battery charging disabled. |
| **`07`** | Max charger current (PV + AC) | `0xE20A` (`×0.1 A`) | `60A` | Range **`0–80A`**. Maximum combined charging current (AC charger + PV charger). *(Modbus `0xE001` sets PV-only cap separately.)* |
| **`08`** | Battery Type | `0xE004` (`enum`) | `GEL` (`3`) | **`USE` (`0`)**: User-defined (all battery params adjustable).<br>**`SLd` (`1`)**: Sealed lead-acid (CV 28.8V, Float 27.6V).<br>**`FLd` (`2`)**: Flooded/vented lead-acid (CV 29.2V, Float 27.6V).<br>**`GEL` (`3`, default)**: Gel lead-acid (CV 28.4V, Float 27.6V).<br>**`LF07`/`LF08`/`LF09` (`7`/`8`/`9`)**: 7S (24.8V) / 8S (28.4V) / 9S (31.8V) LiFePO4 (adjustable).<br>**`NCA` (`10`=N07 / `11`=N08)**: Ternary lithium (default CV 28.4–28.8V / 31.6V, adjustable). |
| **`09`** | Battery boost charge voltage | `0xE008` (`12V×0.1V`) | `28.8V` | Range **`24V–29.2V`** (step `0.2V`). Bulk/absorption target voltage. Valid for `USE` and Lithium. |
| **`10`** | Battery boost charge time | `0xE012` (`min`) | `120 min` | Range **`5–900 min`** (step `5 min`). Maximum time at boost voltage `[09]` during CV charging. Valid for `USE` and Lithium. |
| **`11`** | Battery floating charge voltage | `0xE009` (`12V×0.1V`) | `27.6V` | Range **`24V–29.2V`** (step `0.2V`). Float maintenance voltage. Valid when `[08] = USE`. *(Manual p. 26 prints typo "229.V" meaning 29.2V.)* |
| **`12`** | Battery over-discharge voltage (delay off) | `0xE00D` (`12V×0.1V`) | `21.0V` | Range **`20V–24V`** (step `0.2V`). Fault `04`: turns off inverter output after delay `[13]`. Valid for `USE` and Lithium. |
| **`13`** | Battery over-discharge delay time | `0xE010` (`sec`) | `5s` | Range **`5s–55s`** (step `5s`). Delay after dropping below `[12]` before cutting inverter output. Valid for `USE` and Lithium. |
| **`14`** | Battery under-voltage alarm | `0xE00C` (`12V×0.1V`) | `22.0V` | Range **`20V–26V`** (step `0.2V`). Fault `01`: triggers low-voltage alarm without turning off output (recovers at `[14] + 0.4V`). |
| **`15`** | Battery discharge limit voltage | `0xE00E` (`12V×0.1V`) | `20.0V` | Range **`20V–26V`** (step `0.2V`). Turns off inverter output **immediately** (no delay) if battery drops below `[15]`. |
| **`16`** | Battery equalization enable | `0xE206` (`bool`) | `ENA` (`1`) | **`DIS` (`0`)**: Disabled (required for LiFePO4/Lithium).<br>**`ENA` (`1`, default)**: Enabled (valid for `FLd` and `SLd` lead-acid only). |
| **`17`** | Battery equalization voltage | `0xE007` (`12V×0.1V`) | `29.2V` | Range **`24V–29.2V`** (step `0.2V`). Equalization target voltage (`FLd`/`SLd` only). |
| **`18`** | Battery equalized time | `0xE011` (`min`) | `120 min` | Range **`5–900 min`** (step `5 min`; `0` = off). Equalization duration (`FLd`/`SLd` only). |
| **`19`** | Battery equalized time out | `0xE023` (`min`) | `120 min` | Range **`5–900 min`** (step `5 min`). Equalization timeout/delay (`FLd`/`SLd` only). |
| **`20`** | Battery equalization interval | `0xE013` (`days`) | `30 days` | Range **`0–30 days`** (step `1 day`). Days between equalization cycles (`FLd`/`SLd` only). |
| **`21`** | Battery equalization immediately | `0xDF0D` (`bool`) | `DIS` / `ENA` | **`DIS` (`0`)**: Stop equalizing charge immediately.<br>**`ENA` (`1`)**: Start equalizing charge immediately (one-shot command). |
| **`22`** | Power saving mode | `0xE20C` (`bool`) | `DIS` (`0`) | **`DIS` (`0`, default)**: Disabled.<br>**`ENA` (`1`)**: Turns off AC output after a delay if load < 50W; auto-restarts when load > 50W. |
| **`23`** | Restart when overload | `0xE20D` (`bool`) | `ENA` (`1`) | **`DIS` (`0`)**: Stay off after overload.<br>**`ENA` (`1`, default)**: Auto-restart after 3-minute delay (locks out after 5 cumulative trips). |
| **`24`** | Restart when over temperature | `0xE20E` (`bool`) | `ENA` (`1`) | **`DIS` (`0`)**: Stay off after over-temp.<br>**`ENA` (`1`, default)**: Auto-restart once heatsink cools down. |
| **`25`** | Alarm enable | `0xE210` (`bool`) | `ENA` (`1`) | **`DIS` (`0`)**: Audible alarm muted.<br>**`ENA` (`1`, default)**: Audible alarm enabled. |
| **`26`** | Beeps while primary source is interrupted | `0xE211` (`bool`) | `ENA` (`1`) | **`DIS` (`0`)**: Disabled.<br>**`ENA` (`1`, default)**: Beeps when primary input source status changes. |
| **`27`** | Bypass output when overload | `0xE212` (`bool`) | `ENA` (`1`) | **`DIS` (`0`)**: Disabled.<br>**`ENA` (`1`, default)**: Auto-transfer to Mains bypass when inverter overloads. |
| **`28`** | Max AC charger current | `0xE205` (`×0.1 A`) | `40A` | Range **`0–40A`**. Maximum Mains/utility battery charging current. |
| **`29`** | Split Phase | `0xE214` (`bool`) | `DIS` (`0`) | **`DIS` (`0`, default)**: Supply for industrial-frequency split-phase transformer disabled.<br>**`ENA` (`1`)**: Enabled. |
| **`32`** | RS485-2 communication | `0xE215` (`enum`) | `SLA` (`0`) | **`SLA` (`0`, default)**: RS485-2 port for PC / telemetry host.<br>**`BMS` (`1`)**: RS485-2 port for Lithium BMS communication.<br>**`CAN` (`2`)**: CAN-bus BMS (supported firmware). |
| **`33`** | Battery BMS communication protocol | `0xE21B` (`enum`) | `PAC`/`PYL` | Active when `[32] = BMS`: `PAC` (`0`=PACE), `RDA` (`1`=Ritar), `AOG` (`2`=ALLGRAND), `OLT` (`3`=OLITER), `HWD` (`4`=SUNWODA), `DAQ` (`5`=DAKING), `WOW` (`6`=SRNE), `PYL` (`7`=PYLONTECH), `UOL` (`8`=WEILAN). |
| **`34`** | Hybrid output function | `0xE037` (`enum`) | `DIS` (`0`) | **`DIS` (`0`, default)**: Disabled.<br>**`Lod` (`1`)**: In `UTI` mode, PV first charges battery and surplus PV powers the AC load without exporting to grid. |
| **`35`** | Battery undervoltage recovery point | `0xE00B` (`12V×0.1V`) | `26.0V` | Battery voltage must recover above `[35]` after Fault `04` low-voltage cutoff before inverter restarts output. |
| **`37`** | Battery fully charged recovery point | `0xE00A` (`12V×0.1V`) | `26.0V` | After reaching full charge, battery voltage must drop below `[37]` before a new bulk recharge cycle starts. |
| **`38`** | AC output voltage setting *(Standby only)* | `0xE208` (`×0.1 V`) | `120Vac` | **`100Vac`** / **`105Vac`** / **`110Vac`** / **`120Vac`** (default). Rated power scales as `P_rated × (V_set / 120)`. Must be in Standby mode to change. |
| **`40`** | Select upgrade target | *(LCD + USB disk)* | `NUL` | **`NUL`**: No action. **`STN`**: Comm board upgrade. **`DSP`**: Inverter DSP upgrade (firmware file in USB flash drive root). |
| **`57`** | Stop charging current | `0xE01C` (`×0.1 A`) | `2A` | Charging stops when CV tail current falls below `[57]` (Lithium). |
| **`58`** | Discharge alarm SOC setting | `0xE01E` (`%`) | `15%` | Low-SOC alarm below `[58]` (valid when BMS comm is normal). |
| **`59`** | Cut-off discharge SOC setting | `0xE00F` (`%`) | `5%` | Stops discharging below `[59]` (valid when BMS comm is normal). |
| **`60`** | Cut-off charge SOC setting | `0xE01D` (`%`) | `100%` | Stops charging at `≥ [60]` (valid when BMS comm is normal). |
| **`61`** | Switch to mains SOC setting | `0xE01F` (`%`) | `10%` | In `SBU` with BMS, switches to Mains when SOC `< [61]`. |
| **`62`** | Switch to inverter output SOC setting | `0xE020` (`%`) | `100%` | In `SBU` with BMS, switches back to Inverter when SOC `≥ [62]`. |

### Additional Modbus-Only SRNE Registers
| Register | Name | Scale | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `0xE001` | `PvChgCurrSet` | `×0.1 A` | `80A` | Dedicated Max PV-Only charge current cap. |
| `0xE002` | `BatRateCap` | `1 Ah` | `100 Ah` | Rated battery bank capacity in Ah. |
| `0xE005` | `BatOverVolt` | `12V×0.1V` | `30.0V` | Over-voltage disconnection threshold. |
| `0xE006` | `BatChgLimitVolt` | `12V×0.1V` | `28.8V` | Hard upper charging voltage limit. |
| `0xE015` | `ChgMaxTemper` | `1 °C` (signed) | `60 °C` | Charge high-temperature cutoff. |
| `0xE016` | `ChgMinTemper` | `1 °C` (signed) | `-30 °C` | Charge low-temperature cutoff (`0 °C` for LiFePO4). |
| `0xE039` | `PvPowerPrioritySet` | `enum` | `0` | `0` = Charging priority, `1` = Load priority (SRNE v1.90+). |

---

## 4. Battery Type Parameters — Lead-Acid (Manual p. 32, 24V Model)

| Parameter | Setting / Reg | Sealed (`SLD`) | Gel (`GEL`, Default) | Flooded (`FLD`) | User-Defined (`USE`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Overvoltage disconnection voltage | `0xE005` | 30.0V | 30.0V | 31.0V | 18–30V |
| Battery fully charged recovery point | `[37]` `0xE00A` | 26.0V (Adj.) | 26.0V (Adj.) | 26.0V (Adj.) | 26.0V (Adj.) |
| Equalizing charge voltage | `[17]` `0xE007` | 29.2V | — | 29.6V | 18–30V |
| Boost charge voltage | `[09]` `0xE008` | 28.8V | 28.4V | 29.2V | 18–30V (Adj.) |
| Floating charge voltage | `[11]` `0xE009` | 27.6V | 27.6V | 27.6V | 18–30V (Adj.) |
| Undervoltage alarm voltage (01 fault) | `[14]` `0xE00C` | 22.0V | 22.0V | 22.0V | 18–30V (Adj.) |
| Undervoltage alarm recovery (01 fault) | Auto | `[14]` + 0.4V | `[14]` + 0.4V | `[14]` + 0.4V | `[14]` + 0.4V |
| Low voltage disconnection (04 fault) | `[12]` `0xE00D` | 21.0V | 21.0V | 21.0V | 18–30V (Adj.) |
| Low voltage disconnect recovery (04 fault) | `[35]` `0xE00B` | 26.0V (Adj.) | 26.0V (Adj.) | 26.0V (Adj.) | 26.0V (Adj.) |
| Discharge limit voltage | `[15]` `0xE00E` | 20.0V | 20.0V | 20.0V | 18–30V (Adj.) |
| Over-discharge delay time | `[13]` `0xE010` | 5s | 5s | 5s | 1–30s (Adj.) |
| Equalizing charge duration | `[18]` `0xE011` | 120 min | — | 120 min | 0–600 min (Adj.) |
| Equalizing charge interval | `[20]` `0xE013` | 30 days | — | 30 days | 0–250 days (Adj.) |
| Boost charge duration | `[10]` `0xE012` | 120 min | 120 min | 120 min | 10–600 min (Adj.) |

---

## 5. Battery Type Parameters — Lithium (Manual p. 33, 24V Model)

| Parameter | Setting / Reg | Ternary `N07` | Ternary `N08` | LiFePO4 `LF07` | **LiFePO4 `LF08` (24V)** | LiFePO4 `LF09` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Overvoltage disconnection voltage | `0xE005` | 31.6V | 33.0V | 30.0V | **30.0V** | 33.0V |
| Battery fully charged recovery point | `[37]` `0xE00A` | 27.4V (Adj.) | 30.4V (Adj.) | 23.2V (Adj.) | **26.8V (Adj.)** | 29.8V (Adj.) |
| Equalizing charge voltage | `[17]` `0xE007` | 28.8V (Adj.) | 31.6V (Adj.) | 24.6V (Adj.) | **28.4V (Adj.)** | 31.6V (Adj.) |
| Boost charge voltage | `[09]` `0xE008` | 28.8V (Adj.) | 31.6V (Adj.) | 24.6V (Adj.) | **28.4V (Adj.)** | 31.6V (Adj.) |
| Floating charge voltage | `[11]` `0xE009` | 28.8V (Adj.) | 31.6V (Adj.) | 24.6V (Adj.) | **28.4V (Adj.)** | 31.6V (Adj.) |
| Undervoltage alarm voltage (01 fault) | `[14]` `0xE00C` | 23.4V (Adj.) | 26.8V (Adj.) | 21.6V (Adj.) | **24.8V (Adj.)** | 27.8V (Adj.) |
| Undervoltage alarm recovery (01 fault) | Auto | `[14]` + 0.4V | `[14]` + 0.4V | `[14]` + 0.4V | **`[14]` + 0.4V** | `[14]` + 0.4V |
| Low voltage disconnection (04 fault) | `[12]` `0xE00D` | 21.0V (Adj.) | 24.0V (Adj.) | 21.0V (Adj.) | **24.4V (Adj.)** | 27.0V (Adj.) |
| Low voltage disconnect recovery (04 fault) | `[35]` `0xE00B` | 26.0V (Adj.) | 29.6V (Adj.) | 23.8V (Adj.) | **27.2V (Adj.)** | 30.6V (Adj.) |
| Discharge limit voltage | `[15]` `0xE00E` | 19.6V | 22.4V | 20.4V | **23.2V** | 26.2V |
| Over-discharge delay time | `[13]` `0xE010` | 30s (Adj.) | 30s (Adj.) | 30s (Adj.) | **30s (Adj.)** | 30s (Adj.) |
| Equalizing charge duration | `[18]` `0xE011` | — | — | — | **—** | — |
| Equalizing charge interval | `[20]` `0xE013` | — | — | — | **—** | — |
| Boost charge duration | `[10]` `0xE012` | 120 min | 120 min | 120 min | **120 min** | 120 min |
