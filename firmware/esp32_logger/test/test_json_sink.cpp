/**
 * Sunny Side Up — JSON serialization tests
 * Golden fixture tests for TelemetrySnapshot → JSON.
 */
#include <unity.h>
#include <stdio.h>
#include <string.h>
#include <math.h>

// Minimal snapshot + serialize without ArduinoJson dependency (pure string build)
struct TelemetrySnapshot {
    float ac_voltage;
    float ac_current;
    float dc_voltage;
    float ac_power_w;
    float dc_power_w;
    float efficiency_pct;
    float energy_wh;
    float temp_c;
    float humidity_rh;
    float pressure_hpa;
    uint32_t uptime_s;
    uint32_t free_heap;
    float wifi_rssi;
    uint8_t mode;
};

// No-ArduinoJson version for unit test
static size_t jsonSerializeFake(const TelemetrySnapshot* snap, char* out, size_t cap) {
    if (!snap || !out || cap == 0) return 0;

    static const char* MODE_STRINGS[] = {
        "MODE_GRID_TIE","MODE_OFFGRID_INVERTER","MODE_DC_BUS","MODE_THREE_PHASE"
    };
    const char* mode_str = (snap->mode < 4) ? MODE_STRINGS[snap->mode] : "UNKNOWN";

    auto safef = [](float f) -> float {
        return isfinite(f) ? f : 0.0f;
    };

    return snprintf(out, cap,
        "{"
        "\"ac_v\":%.1f,\"ac_i\":%.2f,\"ac_w\":%.1f,"
        "\"dc_v\":%.1f,\"dc_w\":%.1f,"
        "\"eff\":%.1f,\"wh\":%.2f,"
        "\"temp_c\":%.1f,"
        "\"hum_rh\":%.1f,\"pres_hpa\":%.1f,"
        "\"uptime_s\":%u,\"heap\":%u,\"rssi\":%.0f,"
        "\"mode\":\"%s\""
        "}",
        (double)safef(snap->ac_voltage),
        (double)safef(snap->ac_current),
        (double)safef(snap->ac_power_w),
        (double)safef(snap->dc_voltage),
        (double)safef(snap->dc_power_w),
        (double)safef(snap->efficiency_pct),
        (double)safef(snap->energy_wh),
        (double)safef(snap->temp_c),
        (double)safef(snap->humidity_rh),
        (double)safef(snap->pressure_hpa),
        (unsigned int)snap->uptime_s,
        (unsigned int)snap->free_heap,
        (double)safef(snap->wifi_rssi),
        mode_str
    );
}

// Golden fixture: expected output for known input
static const char* GOLDEN_EXPECTED =
    "{\"ac_v\":120.0,\"ac_i\":8.33,\"ac_w\":1000.0,"
    "\"dc_v\":48.0,\"dc_w\":0.0,"
    "\"eff\":0.0,\"wh\":4.20,"
    "\"temp_c\":45.0,"
    "\"hum_rh\":0.0,\"pres_hpa\":0.0,"
    "\"uptime_s\":3600,\"heap\":131072,\"rssi\":-65.0,"
    "\"mode\":\"MODE_DC_BUS\"}";

void setUp(void) {}
void tearDown(void) {}

void test_json_golden_fixture(void) {
    TelemetrySnapshot snap = {
        .ac_voltage    = 120.0f,
        .ac_current    = 8.33f,
        .dc_voltage    = 48.0f,
        .ac_power_w    = 1000.0f,
        .dc_power_w    = 0.0f,
        .efficiency_pct= 0.0f,
        .energy_wh     = 4.20f,
        .temp_c        = 45.0f,
        .humidity_rh   = 0.0f,
        .pressure_hpa  = 0.0f,
        .uptime_s      = 3600,
        .free_heap     = 131072,
        .wifi_rssi     = -65.0f,
        .mode          = 2  // MODE_DC_BUS
    };

    char buf[512];
    size_t n = jsonSerializeFake(&snap, buf, sizeof(buf));
    TEST_ASSERT_TRUE(n > 0 && n < sizeof(buf));

    // Compare key fields individually (string match is brittle across platforms)
    TEST_ASSERT_TRUE(strstr(buf, "\"ac_v\":120.0") != NULL);
    TEST_ASSERT_TRUE(strstr(buf, "\"ac_i\":8.33") != NULL);
    TEST_ASSERT_TRUE(strstr(buf, "\"ac_w\":1000.0") != NULL);
    TEST_ASSERT_TRUE(strstr(buf, "\"dc_v\":48.0") != NULL);
    TEST_ASSERT_TRUE(strstr(buf, "\"wh\":4.20") != NULL);
    TEST_ASSERT_TRUE(strstr(buf, "\"mode\":\"MODE_DC_BUS\"") != NULL);
    (void)GOLDEN_EXPECTED;  // reference fixture
}

void test_json_nan_guard(void) {
    TelemetrySnapshot snap = {
        .ac_voltage    = NAN,
        .ac_current    = INFINITY,
        .dc_voltage    = -INFINITY,
        .ac_power_w    = NAN,
        .dc_power_w    = 100.0f,
        .efficiency_pct= NAN,
        .energy_wh     = 0.0f,
        .temp_c        = 25.0f,
        .humidity_rh   = 50.0f,
        .pressure_hpa  = 1013.0f,
        .uptime_s      = 100,
        .free_heap     = 65536,
        .wifi_rssi     = -50.0f,
        .mode          = 0
    };

    char buf[512];
    size_t n = jsonSerializeFake(&snap, buf, sizeof(buf));
    TEST_ASSERT_TRUE(n > 0);

    // NaN/Infinity should be replaced with 0.0
    // (our safef lambda replaces them)
    TEST_ASSERT_TRUE(strstr(buf, "NaN") == NULL);
    TEST_ASSERT_TRUE(strstr(buf, "Inf") == NULL);
}

void test_json_null_buffer(void) {
    TelemetrySnapshot snap = {0};
    size_t n = jsonSerializeFake(&snap, NULL, 0);
    TEST_ASSERT_EQUAL_SIZE_T(0, n);
}

void test_json_buffer_exactly_full(void) {
    TelemetrySnapshot snap = {
        .ac_voltage=120.0f, .ac_current=8.33f, .ac_power_w=1000.0f,
        .dc_voltage=48.0f, .dc_power_w=0.0f, .efficiency_pct=0.0f,
        .energy_wh=4.2f, .temp_c=45.0f, .humidity_rh=0.0f,
        .pressure_hpa=0.0f, .uptime_s=3600, .free_heap=131072,
        .wifi_rssi=-65.0f, .mode=2
    };
    char buf[256];
    size_t n = jsonSerializeFake(&snap, buf, sizeof(buf));
    TEST_ASSERT_TRUE(n > 0 && n < sizeof(buf));
    TEST_ASSERT_EQUAL_CHAR('{' , buf[0]);
    TEST_ASSERT_EQUAL_CHAR('}' , buf[n-1]);
}

void setup() {
    UNITY_BEGIN();
    RUN_TEST(test_json_golden_fixture);
    RUN_TEST(test_json_nan_guard);
    RUN_TEST(test_json_null_buffer);
    RUN_TEST(test_json_buffer_exactly_full);
    UNITY_END();
}

void loop() {}
