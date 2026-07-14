/**
 * =============================================================================
 *  Sunny Side Up — ESP32-S3 Telemetry Logger
 *  main.cpp  |  PlatformIO entry point
 *
 *  Modes (compile-time, set in src/config.h):
 *    MODE_GRID_TIE / MODE_OFFGRID_INVERTER / MODE_DC_BUS / MODE_THREE_PHASE
 *
 *  Data flow:
 *    Sensors (V, I, T, BME280)
 *      → TelemetrySnapshot
 *        → JSON  POST /api/telemetry
 *        → CBOR  POST /api/telemetry/cbor  (auto-fallback to JSON on 415)
 *        → NVS queue (if offline) → replay on reconnect
 *
 *  Power management:
 *    Deep-sleep after IDLE_TIMEOUT_S below IDLE_POWER_THRESHOLD_W.
 *    RTC slow memory retains Wi-Fi credentials across sleep cycles.
 *
 *  Compilation:
 *    pio run             — default (N32R8, OPI PSRAM, OTA)
 *    pio run -e n16r8    — N16R8 variant
 *    pio run -e n8r8      — N8R8 variant (no PSRAM)
 *    pio test -e native   — Unity unit tests
 * =============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <esp_task_wdt.h>
#include <esp_system.h>

// Config (must be before other includes that use SSU_* macros)
#include "config.h"

// Secrets (must exist — copy from secrets.h.template)
#include "secrets.h"

// Stringify helper for macro expansion
#define STRINGIFY(x) #x
#define STRINGIFY_VAL(x) STRINGIFY(x)

// Subsystem headers
#include "sensors/voltage.h"
#include "sensors/current.h"
#include "sensors/temperature.h"
#include "sensors/bme280.h"

#include "net/wifi_manager.h"
#include "net/http_client.h"
#include "net/backoff.h"
#include "net/mdns_discovery.h"

#include "power/mode.h"
#include "power/energy_accumulator.h"
#include "power/deep_sleep.h"

#include "output/json_sink.h"
#include "output/cbor_sink.h"
#include "output/queue_persistent.h"

#include "led/ws2812_status.h"

// =============================================================================
// Global singleton instances
// =============================================================================

static ACVoltageSensor   g_ac_voltage(PIN_AC_VOLTAGE, ZMPT_SCALING_FACTOR, ZMPT_VRMS_OFFSET_COUNTS);
static CurrentSensor     g_ac_current(PIN_AC_CURRENT);
static TemperatureSensor g_temperature(PIN_DS18B20);
static BME280Sensor      g_bme280;

static WifiManager       g_wifi;
static WS2812Status      g_led(PIN_WS2812);

static EnergyAccumulator g_energy;
static PersistentQueue   g_queue;

static uint32_t g_loop_count      = 0;
static uint32_t g_tx_count       = 0;
static uint32_t g_last_tx_ms     = 0;
static uint32_t g_last_telem_ms  = 0;
static bool     g_cbor_supported = true;   // attempt CBOR; fall back to JSON on 415

// =============================================================================
// Watchdog — each iteration resets; if loop stalls we get panic
// =============================================================================
static void setupWatchdog() {
    // timeout in seconds, panic=true triggers panic handler on timeout
    esp_task_wdt_init(30, true);
    esp_task_wdt_add(NULL);
}

// =============================================================================
// Per-mode power calculations
// =============================================================================

static void updatePowerModeDCBus(TelemetrySnapshot* snap) {
    // DC bus is the primary measurement; AC is grid metrics
    snap->ac_power_w  = snap->ac_voltage * snap->ac_current;
    snap->dc_power_w  = snap->dc_voltage * (snap->ac_current); // DC current approx via same CT
    snap->dc_voltage  = g_ac_current.lastIRMS() > 0.05f
                          ? snap->dc_voltage  // from resistor divider on DC bus
                          : 0.0f;

    if (snap->dc_power_w > POWER_VALID_MIN_VOLTS * POWER_VALID_MIN_AMPS) {
        snap->efficiency_pct = (snap->ac_power_w / snap->dc_power_w) * 100.0f;
        if (snap->efficiency_pct > 100.0f) snap->efficiency_pct = 100.0f;
    } else {
        snap->efficiency_pct = 0.0f;
    }
}

static void updatePowerModeGridTie(TelemetrySnapshot* snap) {
    snap->ac_power_w = snap->ac_voltage * snap->ac_current;
    snap->dc_power_w = 0.0f;
    snap->efficiency_pct = 0.0f;  // no DC measurement in grid-tie mode
}

static void updatePowerModeOffGrid(TelemetrySnapshot* snap) {
    // Battery → inverter: both DC and AC power are meaningful
    snap->dc_power_w  = snap->dc_voltage * snap->ac_current; // DC current approx
    snap->ac_power_w  = snap->ac_voltage * snap->ac_current;
    if (snap->dc_power_w > 1.0f) {
        snap->efficiency_pct = (snap->ac_power_w / snap->dc_power_w) * 100.0f;
        if (snap->efficiency_pct > 100.0f) snap->efficiency_pct = 100.0f;
    } else {
        snap->efficiency_pct = 0.0f;
    }
}

static void updatePowerModeThreePhase(TelemetrySnapshot* snap) {
    // Phase 1 only for now (3-phase uses 3 CT clamps — see config.h PIN_AC_CURRENT)
    snap->ac_power_w  = snap->ac_voltage * snap->ac_current;
    snap->dc_power_w  = 0.0f;
    snap->efficiency_pct = 0.0f;
    (void)snap;
}

// =============================================================================
// Telemetry sampling — called every TELEMETRY_INTERVAL_MS
// =============================================================================

static void sampleSensors(TelemetrySnapshot* snap) {
    snap->uptime_s   = millis() / 1000;
    snap->free_heap  = ESP.getFreeHeap();

    // AC voltage (ZMPT101B)
    snap->ac_voltage = g_ac_voltage.readRMS();

    // AC/DC current (SCT-013 or ACS712)
    snap->ac_current = g_ac_current.readRMS();

    // DC bus voltage (resistor divider on ADC1_CH2)
    // Read raw and convert
    int raw_dc = analogRead(PIN_DC_VOLTAGE);
    snap->dc_voltage = (static_cast<float>(raw_dc) / DC_VOLT_MAX_ADC) * 3.3f * DC_VOLT_DIVIDER_RATIO;

    // Temperature (DS18B20)
    snap->temp_c = g_temperature.readCelsius();

    // BME280 (optional)
    if (BME280_ENABLED) {
        BME280Data bme = g_bme280.read();
        snap->humidity_rh  = bme.humidity_rh;
        snap->pressure_hpa = bme.pressure_hpa;
    } else {
        snap->humidity_rh  = 0.0f;
        snap->pressure_hpa = 0.0f;
    }

    // Mode-dependent power
#if SSU_MODE == MODE_DC_BUS
    updatePowerModeDCBus(snap);
#elif SSU_MODE == MODE_GRID_TIE
    updatePowerModeGridTie(snap);
#elif SSU_MODE == MODE_OFFGRID_INVERTER
    updatePowerModeOffGrid(snap);
#elif SSU_MODE == MODE_THREE_PHASE
    updatePowerModeThreePhase(snap);
#endif

    // Energy accumulation (1 Hz rate = 1 sample/s per TELEMETRY_INTERVAL_MS/1000 s)
    float power_w = (snap->ac_power_w > 0) ? snap->ac_power_w : snap->dc_power_w;
    if (power_w < POWER_VALID_MIN_VOLTS * POWER_VALID_MIN_AMPS) power_w = 0;
    g_energy.sample(power_w);
    snap->energy_wh = g_energy.wh();

    // Wi-Fi RSSI
    snap->wifi_rssi = (WiFi.status() == WL_CONNECTED) ? WiFi.RSSI() : -999;
}

// =============================================================================
// Telemetry transmission
// =============================================================================

static bool sendTelemetryJSON(const TelemetrySnapshot* snap) {
    char buf[512];
    size_t n = jsonSerialize(snap, buf, sizeof(buf));
    if (n == 0) return false;

    int http_code = 0;
    HttpResult r = httpPostJson("/api/telemetry", buf, &http_code);
    return r == HttpResult::OK;
}

static bool sendTelemetryCBOR(const TelemetrySnapshot* snap) {
    uint8_t buf[256];
    size_t n = cborSerialize(snap, buf, sizeof(buf));
    if (n == 0) return false;

    int http_code = 0;
    bool ok = httpPost("/api/telemetry/cbor", buf, n, "application/cbor", &http_code);
    if (!ok && http_code == 415) {
        g_cbor_supported = false;  // server doesn't support CBOR; fall back
    }
    return ok;
}

static bool sendTelemetry(const TelemetrySnapshot* snap) {
    bool ok;
    if (g_cbor_supported) {
        ok = sendTelemetryCBOR(snap);
        if (!ok && !g_cbor_supported) {
            ok = sendTelemetryJSON(snap);  // fall back to JSON
        }
    } else {
        ok = sendTelemetryJSON(snap);
    }

    if (ok) {
        g_tx_count++;
        g_last_tx_ms = millis();
    }
    return ok;
}

// =============================================================================
// OTA handle (compile-time flag)
// =============================================================================
#ifdef USE_ARDUINOOTA
#include <ArduinoOTA.h>
static void setupOTA() {
    ArduinoOTA.setPort(OTA_PORT);
    ArduinoOTA.setHostname(INVERTER_ID);
    ArduinoOTA.setPasswordHash("");  // set explicitly via espota or dashboard
    ArduinoOTA.begin();
}
#endif

// =============================================================================
// Setup
// =============================================================================

void setup() {
    Serial.begin(115200);
    delay(500);
    Serial.printf("\n\n[SSU] Sunny Side Up — ESP32-S3 Logger — mode=%s\n", SSU_MODE_STR);
    Serial.printf("[SSU] Board variant: %s  PSRAM: %s\n",
                  STRINGIFY_VAL(SSU_BOARD_VARIANT),
#ifdef BOARD_HAS_PSRAM
                  "yes"
#else
                  "no"
#endif
                  );

    // Watchdog
    setupWatchdog();

    // Boot cause (brown-out, deep-sleep wake, etc.)
    deepSleepLogBootCause();

    // Status LED
    g_led.begin();

    // Sensors
    if (!g_ac_voltage.selfTest()) {
        Serial.println("[WARN] AC voltage sensor not responding on GPIO4");
    }
    if (!g_ac_current.selfTest()) {
        Serial.println("[WARN] Current sensor not responding on GPIO5");
    }
    if (!g_temperature.begin()) {
        Serial.println("[WARN] DS18B20 not found on GPIO7");
    }
#if BME280_ENABLED
    if (!g_bme280.begin()) {
        Serial.println("[WARN] BME280 not found on I2C GPIO8/9");
    }
#endif

    // Persistent queue
    g_queue.begin();

    // Wi-Fi
    g_wifi.begin();

    // OTA (if enabled at compile-time)
#ifdef USE_ARDUINOOTA
    setupOTA();
#endif

    Serial.printf("[SSU] Heap at setup end: %u B\n", ESP.getFreeHeap());
}

// =============================================================================
// Loop
// =============================================================================

void loop() {
    esp_task_wdt_reset();   // kick the watchdog every loop

    g_loop_count++;
    uint32_t now_ms = millis();

    // --- Wi-Fi state machine ---
    WifiState wstate = g_wifi.loop();

    // --- LED state ---
    switch (wstate) {
        case WifiState::CONNECTED:
            if (now_ms - g_last_tx_ms < 3000) {
                g_led.set(StatusLed::CYAN);   // transmitting
            } else {
                g_led.set(StatusLed::GREEN);  // connected, idle
            }
            break;
        case WifiState::AP_MODE:
            g_led.set(StatusLed::BLUE);
            break;
        case WifiState::CONNECTING:
            g_led.blink(StatusLed::YELLOW, 200, 800, 1);
            break;
        default:
            g_led.set(StatusLed::RED);
            break;
    }
    g_led.loop();

    // --- Sensor sampling + telemetry posting ---
    if (now_ms - g_last_telem_ms >= TELEMETRY_INTERVAL_MS) {
        g_last_telem_ms = now_ms;

        TelemetrySnapshot snap;
        memset(&snap, 0, sizeof(snap));
        sampleSensors(&snap);

        // Print to serial
        Serial.printf("[TELEM] V_ac=%.1f I_ac=%.2f W=%.1f  V_dc=%.1f  eff=%.1f%%  T=%.1f°C  heap=%u\n",
                      snap.ac_voltage, snap.ac_current, snap.ac_power_w,
                      snap.dc_voltage, snap.efficiency_pct,
                      snap.temp_c, snap.free_heap);

        // Attempt POST
        bool sent = false;
        if (g_wifi.isConnected()) {
            sent = sendTelemetry(&snap);
            if (!sent) {
                // Network error — queue for later
                TelemetryRecord rec;
                memset(&rec, 0, sizeof(rec));
                rec.cbor_len = cborSerialize(&snap, rec.cbor, sizeof(rec.cbor));
                rec.timestamp_ms = now_ms;
                if (rec.cbor_len > 0) {
                    g_queue.enqueue(&rec);
                    g_led.set(StatusLed::MAGENTA);  // queued
                }
                Serial.println("[WARN] POST failed — queued for retry");
            }
        } else {
            // Offline — queue
            TelemetryRecord rec;
            memset(&rec, 0, sizeof(rec));
            rec.cbor_len = cborSerialize(&snap, rec.cbor, sizeof(rec.cbor));
            rec.timestamp_ms = now_ms;
            if (rec.cbor_len > 0) g_queue.enqueue(&rec);
        }

        // Drain offline queue if back online
        if (g_wifi.isConnected() && g_queue.count() > 0) {
            Serial.printf("[INFO] Draining %u offline records\n", g_queue.count());
            size_t sent_q = g_queue.drain([](const TelemetryRecord* r) -> bool {
                int http_code = 0;
                return httpPost("/api/telemetry/cbor", r->cbor, r->cbor_len,
                                "application/cbor", &http_code);
            });
            Serial.printf("[INFO] Queue drain: %u/%u sent\n", sent_q, g_queue.count());
        }

        // --- Power management: deep-sleep when idle ---
        float active_power = (snap.ac_power_w > 0) ? snap.ac_power_w : snap.dc_power_w;
        if (active_power < IDLE_POWER_THRESHOLD_W &&
            (now_ms / 1000) > IDLE_TIMEOUT_S) {
            Serial.printf("[INFO] Idle (%.1f W < %.1f W) — entering deep-sleep for %us\n",
                          active_power, IDLE_POWER_THRESHOLD_W, DEEP_SLEEP_DURATION_S);
            g_led.set(StatusLed::OFF);
            deepSleepEnter(DEEP_SLEEP_DURATION_S);
            // Never returns
        }
    }

    // OTA handle (if enabled)
#ifdef USE_ARDUINOOTA
    ArduinoOTA.handle();
#endif

    delay(10);  // small yield
}
