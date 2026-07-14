# Hardware Register Map & Calibration Guide

## GPIO Pinout (ESP32-S3 DevKitC-1)

| GPIO | Function               | Sensor / Device          | ADC Channel   |
|------|------------------------|--------------------------|---------------|
| 4    | AC Voltage (ZMPT101B)  | ZMPT101B module output   | ADC1_CH0      |
| 5    | AC/DC Current         | SCT-013-030 (33Ω) OR ACS712-30A | ADC1_CH1 |
| 6    | DC Bus Voltage        | 100k/10k resistor divider | ADC1_CH2     |
| 7    | Temperature           | DS18B20 (1-Wire)         | —             |
| 8    | BME280 SDA (I2C)      | BME280 I2C data          | —             |
| 9    | BME280 SCL (I2C)      | BME280 I2C clock         | —             |
| 48   | Status LED            | WS2812B (1 pixel)        | —             |

---

## ADC Calibration Mathematics

### AC Voltage — ZMPT101B Module

The ZMPT101B is an isolated AC voltage sensor that outputs a centred voltage around 2.5 V.

```
V_reading = ADC_counts × (3.3 V / 4095)
V_rms    = (V_reading − V_offset) × ZMPT_SCALING_FACTOR
```

Where:
- `V_offset` = 2048 counts × (3.3/4095) = 1.65 V (theoretical midpoint)
- `ZMPT_SCALING_FACTOR` = empirical calibration constant (~46.0 by default)

**Empirical calibration procedure:**
1. Connect a known AC source (e.g. a Variac set to exactly 120 VAC).
2. Read raw ADC counts on GPIO4.
3. Calculate: `ZMPT_SCALING_FACTOR = V_known / (V_read − 1.65)`
4. Update `ZMPT_SCALING_FACTOR` in `src/config.h`.

**Example:**
- Variac set to 120.0 V AC.
- Raw ADC reads centred at 2048 ± 100 counts amplitude.
- `V_read_rms = 100 × (3.3/4095) = 0.0806 V` across burden.
- `ZMPT_SCALING_FACTOR = 120.0 / 0.0806 ≈ 1488` ← recalculate properly with peak detection.

### AC Current — SCT-013-030 CT Clamp

The SCT-013-030 outputs 30 mA AC when 30 A AC flows through the clamp.

```
I_primary = V_burden / (SCT_SENSITIVITY × BURDEN_R)
V_burden = ADC_counts_rms × (3.3 / 4095)
```

- `SCT_SENSITIVITY` = 0.030 A/A (30 mA per 30 A = 0.001, but expressed per unit = 1/1000)
- `BURDEN_R` = 33 Ω (standard for SCT-013 with 33Ω burden)

**Example:**
- 30 A AC flowing → 30 mA secondary → 0.99 Vrms across 33Ω
- ADC RMS = 0.99 / (3.3/4095) ≈ 1229 counts
- Software computes: `I = (1229 × 3.3/4095) / (0.030 × 33) = 29.9 A` ✓

### AC Current — ACS712-30A (Alternative)

```
I_amps = (V_read − 2.5 V) / 0.066 V/A
```

- Zero-point at 2.5 V (no current)
- 66 mV/A sensitivity
- Bidirectional: positive = positive current direction

**Example:**
- 10 A flowing → V_out = 2.5 + 0.066×10 = 3.16 V
- ADC: 3.16 / (3.3/4095) ≈ 3921 counts
- Software: (3921 − 2048) × (3.3/4095) / 0.066 = 9.97 A ✓

### DC Bus Voltage — Resistor Divider

```
V_dc = ADC_counts × (3.3 / 4095) × DIVIDER_RATIO
```

- `DIVIDER_RATIO = (R_top + R_bottom) / R_bottom = (100k + 10k) / 10k = 11.0`
- Maximum measurable: 3.3 × 11 = 36.3 V (for 60 V DC use a 200k/10k divider → ratio 21)

**Fuse:** Always use a 1 A fast-blow fuse on the positive lead before the divider.

### DS18B20 Temperature

- 1-Wire protocol on GPIO7
- 4.7kΩ pull-up between DQ and 3.3V required
- 12-bit resolution: 0.0625 °C LSB, 750 ms conversion time
- Calibration: not adjustable — sensor is factory-calibrated; validate against ice-water bath

### BME280 I2C Environmental Sensor

- I2C address: 0x77 (default) or 0x76 (SDO low)
- Pressure: 300–1100 hPa ±1 hPa
- Temperature: −40 to +85 °C ±1 °C
- Humidity: 0–100% RH ±3%
- No user calibration required (internal factory calibration coefficients)

---

## Mode-Specific Register Maps

### `MODE_DC_BUS` (default — SMHA-4KW-U hybrid integration)

| Field           | Source           | Units | Notes                                 |
|-----------------|------------------|-------|---------------------------------------|
| `ac_v`          | ZMPT101B         | V RMS | AC grid voltage                       |
| `ac_i`          | SCT-013 / ACS712 | A RMS | AC grid / inverter output current      |
| `ac_w`          | derived          | W     | `ac_v × ac_i`                         |
| `dc_v`          | Resistor divider | V DC  | DC bus voltage (PV input or battery)  |
| `dc_w`          | derived          | W     | `dc_v × dc_i` (if DC CT available)    |
| `eff`           | derived          | %     | `ac_w / dc_w × 100` (clamped 0–100)   |
| `wh`            | accumulator      | Wh    | Rolling energy counter                 |
| `temp_c`        | DS18B20         | °C    | Panel backsheet temperature            |
| `hum_rh`        | BME280 (opt.)   | % RH  | Ambient relative humidity              |
| `pres_hpa`      | BME280 (opt.)   | hPa   | Barometric pressure                    |

### `MODE_GRID_TIE`

| Field           | Source           | Units |
|-----------------|------------------|-------|
| `ac_v`          | ZMPT101B         | V RMS |
| `ac_i`          | SCT-013          | A RMS |
| `ac_w`          | derived          | W     |
| `dc_v`          | 0                | —     |
| `dc_w`          | 0                | —     |
| `eff`           | 0 (no DC meas.)  | —     |

### `MODE_OFFGRID_INVERTER`

Same as DC_BUS but with battery-centric labelling:
- `dc_v` = battery voltage
- `ac_w` = inverter AC output
- `dc_w` = battery discharge power

### `MODE_THREE_PHASE`

Phase 1 only (extend CT wiring to 3 clamps on GPIO5, GPIO6, GPIO7):
- `ac_v` = L1 voltage
- `ac_i` = L1 current (expand to 3 CTs for full 3-phase)

---

## Energy Accumulator Mathematics

```
Wh_accumulated = Σ (P_i × Δt_i) / 3600
```

Where `P_i` is the instantaneous power in watts sampled every `TELEMETRY_INTERVAL_MS` milliseconds.

The rolling window (`ENERGY_WINDOW_SAMPLES = 86400`) stores the last N samples.
Daily energy = `accum_ws / 3600` where `accum_ws = Σ P_i` (assuming Δt = 1 s per sample).

**Calibration check:** A 100 W load running for 1 hour should accumulate ~100 Wh.
