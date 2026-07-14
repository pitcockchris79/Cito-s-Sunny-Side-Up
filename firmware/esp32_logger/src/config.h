/**
 * =============================================================================
 *  Sunny Side Up — ESP32-S3 compile-time configuration
 * =============================================================================
 *  Edit these macros to select operating mode, sensor types, calibration
 *  constants, and power-management behaviour.  No need to touch anything
 *  else in the codebase.
 *
 *  Mode selection (pick ONE):
 *    MODE_GRID_TIE        — grid-tie inverter telemetry (AC grid metrics)
 *    MODE_OFFGRID_INVERTER— off-grid inverter ( Batt → AC output)
 *    MODE_DC_BUS          — hybrid / SMHA-4KW-U integration (DC bus primary)
 *    MODE_THREE_PHASE     — three-phase grid-tie (3 × SCT-013)
 * =============================================================================
 */
#ifndef SSU_CONFIG_H
#define SSU_CONFIG_H

// --- Operating mode -----------------------------------------------------------
#ifndef SSU_MODE
#define SSU_MODE MODE_DC_BUS
#endif

// --- Sensor pin assignments (ESP32-S3 DevKitC-1) ------------------------------
#define PIN_AC_VOLTAGE     4   // ADC1_CH0 — ZMPT101B module output
#define PIN_AC_CURRENT     5   // ADC1_CH1 — SCT-013-030 (33Ω burden) OR ACS712-30A
#define PIN_DC_VOLTAGE     6   // ADC1_CH2 — resistor-divider, max 60V DC
#define PIN_DS18B20        7   // GPIO7 — DS18B20 data (1-Wire)
#define PIN_WS2812         48  // GPIO48 — WS2812B status LED (1 pixel)
#define PIN_BME280_SDA     8   // GPIO8  — BME280 I2C SDA
#define PIN_BME280_SCL     9   // GPIO9  — BME280 I2C SCL

// --- ADC calibration (Scenario B — direct analog sensors) --------------------
// These must be tuned against a known meter at steady-state.

// ZMPT101B AC voltage sensor
//   At 120 VAC the module outputs ~2.5 V (midpoint) ± 0.625 Vrms
//   ADC_FS = 3.3 V, 12-bit → 4095 counts, ADS1115: 32767 counts at GAIN_ONE
#ifndef ZMPT_SCALING_FACTOR
#define ZMPT_SCALING_FACTOR   46.0f   // counts → RMS volts  (theoretical: 120/2.5×3.3/4095 ≈ 38.6; calibrate empirically)
#endif
#ifndef ZMPT_VRMS_OFFSET_COUNTS
#define ZMPT_VRMS_OFFSET_COUNTS 2048  // ADC midpoint (12-bit)
#endif

// SCT-013-030 (30A primary / 30 mA secondary, 33Ω burden)
//   Burden: 30mA × 33Ω = 0.99 Vrms → ~1245 counts at 12-bit
//   I_RMS = counts / (BURDEN_R × SCT_SENSITIVITY × ADC_FS / 4095)
#ifndef SCT_BURDEN_R
#define SCT_BURDEN_R           33.0f   // Ω
#endif
#ifndef SCT_SENSITIVITY
#define SCT_SENSITIVITY        0.030f  // A per A (30A:30mA = 1000:1)
#endif

// ACS712-30A alternative (hall-effect, 66 mV/A, 2.5 V zero-point)
#ifndef ACS712_SENSITIVITY
#define ACS712_SENSITIVITY     0.066f  // V per A
#endif

// DC bus voltage divider: 100kΩ top / 10kΩ bottom → ratio 11:1
#ifndef DC_VOLT_DIVIDER_RATIO
#define DC_VOLT_DIVIDER_RATIO 11.0f
#endif
#ifndef DC_VOLT_MAX_ADC
#define DC_VOLT_MAX_ADC        4095.0f  // 12-bit
#endif

// --- Temperature (DS18B20) ---------------------------------------------------
#ifndef DS18B20_RESOLUTION
#define DS18B20_RESOLUTION     12      // bits: 9,10,11,12  (12 = 0.0625 °C LSB)
#endif
#ifndef DS18B20_READ_INTERVAL_MS
#define DS18B20_READ_INTERVAL_MS 750   // ms for conversion at 12-bit
#endif

// --- Sampling -----------------------------------------------------------------
// How many AC cycles to sample for one RMS reading (50 Hz → 10 cycles = 200 ms)
#ifndef AC_SAMPLES_PER_CYCLE
#define AC_SAMPLES_PER_CYCLE   200     // ~1 ms per sample at ~200 kSPS total
#endif
#ifndef AC_RMS_SAMPLES
#define AC_RMS_SAMPLES         2000    // samples for one RMS calculation
#endif
#ifndef ADC_SAMPLE_INTERVAL_US
#define ADC_SAMPLE_INTERVAL_US 100     // µs between ADC samples
#endif

// --- Power calculation guards -------------------------------------------------
#ifndef POWER_VALID_MIN_VOLTS
#define POWER_VALID_MIN_VOLTS  5.0f    // V — ignore readings below this
#endif
#ifndef POWER_VALID_MIN_AMPS
#define POWER_VALID_MIN_AMPS   0.05f   // A — ignore readings below this
#endif

// --- Energy accumulator ------------------------------------------------------
// Rolling window size for daily Wh tracking
#ifndef ENERGY_WINDOW_SAMPLES
#define ENERGY_WINDOW_SAMPLES   86400  // 1 Hz × 86400 = 1 day
#endif

// --- Network ------------------------------------------------------------------
#ifndef SSU_AP_SSID_PREFIX
#define SSU_AP_SSID_PREFIX     "Sunny-Setup-"
#endif
#ifndef SSU_AP_PASSWORD
#define SSU_AP_PASSWORD        "solar1234"
#endif
#ifndef MDNS_HOSTNAME
#define MDNS_HOSTNAME          "sunny-logger"
#endif
#ifndef HTTP_TIMEOUT_MS
#define HTTP_TIMEOUT_MS        5000
#endif

// --- Power management ---------------------------------------------------------
// Deep-sleep after IDLE_THRESHOLD_W for IDLE_TIMEOUT_S (whichever comes first)
#ifndef IDLE_POWER_THRESHOLD_W
#define IDLE_POWER_THRESHOLD_W  1.0f
#endif
#ifndef IDLE_TIMEOUT_S
#define IDLE_TIMEOUT_S         300     // 5 minutes
#endif
#ifndef DEEP_SLEEP_DURATION_S
#define DEEP_SLEEP_DURATION_S   60      // sleep for 60 s before wake + measure
#endif

// --- Telemetry POST interval (when awake) ------------------------------------
#ifndef TELEMETRY_INTERVAL_MS
#define TELEMETRY_INTERVAL_MS  5000    // 5 seconds
#endif

// --- OTA (compile-time guard — must also set -DUSE_ARDUINOOTA in platformio.ini)
#ifdef USE_ARDUINOOTA
#ifndef OTA_PORT
#define OTA_PORT               3232
#endif
#endif

// --- Mode-dependent macros ---------------------------------------------------
#if SSU_MODE == MODE_DC_BUS
#define SSU_MODE_STR "MODE_DC_BUS"
#elif SSU_MODE == MODE_GRID_TIE
#define SSU_MODE_STR "MODE_GRID_TIE"
#elif SSU_MODE == MODE_OFFGRID_INVERTER
#define SSU_MODE_STR "MODE_OFFGRID_INVERTER"
#elif SSU_MODE == MODE_THREE_PHASE
#define SSU_MODE_STR "MODE_THREE_PHASE"
#else
#define SSU_MODE_STR "MODE_UNKNOWN"
#endif

#endif // SSU_CONFIG_H
