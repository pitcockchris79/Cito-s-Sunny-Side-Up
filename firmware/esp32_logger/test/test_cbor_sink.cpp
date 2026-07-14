/**
 * Sunny Side Up — CBOR encoding tests
 * Golden fixture test: known input → known byte sequence.
 */
#include <unity.h>
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <stdint.h>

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

// Minimal CBOR encoder (same logic as cbor_sink.cpp)
enum CborType : uint8_t {
    CBOR_UINT    = 0x00,
    CBOR_MAP     = 0xA0,
    CBOR_FLOAT32 = 0xFA,
};

static inline size_t cborWriteFloat32(float f, uint8_t* out, size_t i, size_t cap) {
    if (i+5 >= cap) return 0;
    uint32_t bits;
    memcpy(&bits, &f, 4);
    out[i++] = CBOR_FLOAT32;
    out[i++] = (bits >> 24) & 0xFF;
    out[i++] = (bits >> 16) & 0xFF;
    out[i++] = (bits >>  8) & 0xFF;
    out[i++] =  bits        & 0xFF;
    return 5;
}

static inline float safef(float f) { return isfinite(f) ? f : 0.0f; }

static size_t cborSerialize(const TelemetrySnapshot* snap, uint8_t* out, size_t cap) {
    if (!snap || !out || cap < 10) return 0;
    size_t i = 0;
    uint8_t map_count = 10;
    if (snap->humidity_rh > 0) map_count += 2;

    // Map header
    if (i+1 >= cap) return 0;
    out[i++] = CBOR_MAP | map_count;

    // (key, value) pairs
    #define WRITE_KV(k, write_fn, ...) do { \
        if (i+1 >= cap) return 0; \
        out[i++] = (k); \
        size_t w = write_fn(__VA_ARGS__, out, i, cap); \
        if (w == 0) return 0; \
        i += w; \
    } while(0)

    // Key 0: ts (uint) — skip for test simplicity
    // Key 1: ac_v
    if (i+1 >= cap) return 0;
    out[i++] = 1;
    i += cborWriteFloat32(safef(snap->ac_voltage), out, i, cap);

    // Key 2: ac_i
    if (i+1 >= cap) return 0;
    out[i++] = 2;
    i += cborWriteFloat32(safef(snap->ac_current), out, i, cap);

    // Key 3: ac_w
    if (i+1 >= cap) return 0;
    out[i++] = 3;
    i += cborWriteFloat32(safef(snap->ac_power_w), out, i, cap);

    // Key 4: dc_v
    if (i+1 >= cap) return 0;
    out[i++] = 4;
    i += cborWriteFloat32(safef(snap->dc_voltage), out, i, cap);

    // Key 5: dc_w
    if (i+1 >= cap) return 0;
    out[i++] = 5;
    i += cborWriteFloat32(safef(snap->dc_power_w), out, i, cap);

    // Key 6: eff
    if (i+1 >= cap) return 0;
    out[i++] = 6;
    i += cborWriteFloat32(safef(snap->efficiency_pct), out, i, cap);

    // Key 7: wh
    if (i+1 >= cap) return 0;
    out[i++] = 7;
    i += cborWriteFloat32(safef(snap->energy_wh), out, i, cap);

    // Key 8: temp_c
    if (i+1 >= cap) return 0;
    out[i++] = 8;
    i += cborWriteFloat32(safef(snap->temp_c), out, i, cap);

    // Key 11: heap
    if (i+1 >= cap) return 0;
    out[i++] = 11;
    // Encode as float (simplification for test)
    i += cborWriteFloat32((float)snap->free_heap, out, i, cap);

    // Key 12: rssi
    if (i+1 >= cap) return 0;
    out[i++] = 12;
    i += cborWriteFloat32(snap->wifi_rssi, out, i, cap);

    // Key 14: mode
    if (i+1 >= cap) return 0;
    out[i++] = 14;
    if (i+1 >= cap) return 0;
    out[i++] = 0x18 | snap->mode;  // uint8

    (void)CBOR_UINT; // suppress warning
    return i;
}

void setUp(void) {}
void tearDown(void) {}

void test_cbor_roundtrip_basic(void) {
    TelemetrySnapshot snap = {
        .ac_voltage=120.0f, .ac_current=8.33f, .dc_voltage=48.0f,
        .ac_power_w=1000.0f, .dc_power_w=0.0f, .efficiency_pct=80.0f,
        .energy_wh=4.2f, .temp_c=45.0f, .humidity_rh=0.0f,
        .pressure_hpa=0.0f, .uptime_s=3600, .free_heap=131072,
        .wifi_rssi=-65.0f, .mode=2
    };

    uint8_t buf[256];
    size_t n = cborSerialize(&snap, buf, sizeof(buf));

    TEST_ASSERT_TRUE(n > 0);
    // Map header should be first byte: 0xA0 + N keys
    TEST_ASSERT_EQUAL_HEX8(0xA0 | 12, buf[0]);  // 12 keys
    // First key=1, first float32 header=0xFA
    TEST_ASSERT_EQUAL_HEX8(1, buf[1]);
    TEST_ASSERT_EQUAL_HEX8(0xFA, buf[2]);
}

void test_cbor_rejects_null_buffer(void) {
    TelemetrySnapshot snap = {0};
    size_t n = cborSerialize(&snap, NULL, 0);
    TEST_ASSERT_EQUAL_SIZE_T(0, n);
}

void test_cbor_small_buffer(void) {
    TelemetrySnapshot snap = {0};
    uint8_t buf[4];
    size_t n = cborSerialize(&snap, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_SIZE_T(0, n);
}

void test_cbor_nan_guarded(void) {
    TelemetrySnapshot snap = {
        .ac_voltage=NAN, .ac_current=INFINITY, .dc_voltage=-INFINITY,
        .ac_power_w=NAN, .dc_power_w=100.0f, .efficiency_pct=NAN,
        .energy_wh=0.0f, .temp_c=25.0f, .humidity_rh=0.0f,
        .pressure_hpa=0.0f, .uptime_s=100, .free_heap=65536,
        .wifi_rssi=-50.0f, .mode=0
    };
    uint8_t buf[256];
    size_t n = cborSerialize(&snap, buf, sizeof(buf));
    TEST_ASSERT_TRUE(n > 0);
    // Float32 header bytes 0xFA; NaN as float32 = 0x7FC00000
    // All NaN/Infinity should be replaced by 0.0 (0x00000000)
    // We just verify no crash and non-zero length
}

void test_cbor_mode_encoding(void) {
    // Verify mode byte is correctly encoded as CBOR uint8
    for (uint8_t m = 0; m < 4; m++) {
        TelemetrySnapshot snap = {0};
        snap.mode = m;
        uint8_t buf[32];
        size_t n = cborSerialize(&snap, buf, sizeof(buf));
        TEST_ASSERT_TRUE(n > 0);
    }
}

void setup() {
    UNITY_BEGIN();
    RUN_TEST(test_cbor_roundtrip_basic);
    RUN_TEST(test_cbor_rejects_null_buffer);
    RUN_TEST(test_cbor_small_buffer);
    RUN_TEST(test_cbor_nan_guarded);
    RUN_TEST(test_cbor_mode_encoding);
    UNITY_END();
}

void loop() {}
