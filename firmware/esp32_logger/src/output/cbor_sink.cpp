/**
 *  CBOR telemetry sink — manual CBOR encoding (no external lib needed).
 *
 *  CBOR spec: https://www.rfc-editor.org/rfc/rfc8949
 *  Self-contained implementation: no Arduino-CBOR library dependency.
 */
#include "output/cbor_sink.h"
#include "power/mode.h"
#include <Arduino.h>
#include <cmath>
#include <string.h>

// CBOR type major nibble + additional info
enum CborType : uint8_t {
    CBOR_UINT  = 0x00,
    CBOR_NEGINT= 0x20,
    CBOR_ARRAY = 0x80,
    CBOR_MAP   = 0xA0,
    CBOR_FLOAT32 = 0xFA,
    CBOR_FLOAT16 = 0xF9,
    CBOR_SIMPLE = 0xE0,
    CBOR_FALSE  = 0xF5,
    CBOR_TRUE   = 0xF4,
    CBOR_NULL   = 0xF6,
};

static inline size_t cborWriteUint8(uint8_t  v, uint8_t* out, size_t i, size_t cap) {
    if (i+1 >= cap) return 0;
    out[i++] = v;
    return 1;
}

static inline size_t cborWriteUint32(uint32_t v, uint8_t* out, size_t i, size_t cap) {
    if (i+5 >= cap) return 0;
    out[i++] = CBOR_UINT;
    out[i++] = (v >> 24) & 0xFF;
    out[i++] = (v >> 16) & 0xFF;
    out[i++] = (v >>  8) & 0xFF;
    out[i++] =  v        & 0xFF;
    return 5;
}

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

static inline size_t cborWriteInt8(int8_t v, uint8_t* out, size_t i, size_t cap) {
    if (i+2 >= cap) return 0;
    out[i++] = CBOR_SIMPLE | (31); // simple value 31 = unassigned
    out[i++] = (uint8_t)v;
    return 2;
}

static size_t cborWriteMap8(uint8_t n, uint8_t* out, size_t i, size_t cap) {
    if (i+1 >= cap) return 0;
    out[i++] = CBOR_MAP | n;
    return 1;
}

// Safe float-or-zero for NaN/Infinity guards
static inline float safef(float f) {
    return isfinite(f) ? f : 0.0f;
}

size_t cborSerialize(const TelemetrySnapshot* snap, uint8_t* out, size_t cap) {
    if (!snap || !out || cap < 10) return 0;

    size_t i = 0;
    uint8_t map_count = 10;  // always present keys 0..13
    if (snap->humidity_rh > 0) map_count += 2; // 9, 10

    // Map header
    i += cborWriteMap8(map_count, out, i, cap);

    // Key 0: ts
    i += cborWriteUint8(0, out, i, cap);
    i += cborWriteUint32((uint32_t)millis(), out, i, cap);

    // Key 1: ac_v
    i += cborWriteUint8(1, out, i, cap);
    i += cborWriteFloat32(safef(snap->ac_voltage), out, i, cap);

    // Key 2: ac_i
    i += cborWriteUint8(2, out, i, cap);
    i += cborWriteFloat32(safef(snap->ac_current), out, i, cap);

    // Key 3: ac_w
    i += cborWriteUint8(3, out, i, cap);
    i += cborWriteFloat32(safef(snap->ac_power_w), out, i, cap);

    // Key 4: dc_v
    i += cborWriteUint8(4, out, i, cap);
    i += cborWriteFloat32(safef(snap->dc_voltage), out, i, cap);

    // Key 5: dc_w
    i += cborWriteUint8(5, out, i, cap);
    i += cborWriteFloat32(safef(snap->dc_power_w), out, i, cap);

    // Key 6: eff
    i += cborWriteUint8(6, out, i, cap);
    i += cborWriteFloat32(safef(snap->efficiency_pct), out, i, cap);

    // Key 7: wh
    i += cborWriteUint8(7, out, i, cap);
    i += cborWriteFloat32(safef(snap->energy_wh), out, i, cap);

    // Key 8: temp_c
    i += cborWriteUint8(8, out, i, cap);
    i += cborWriteFloat32(safef(snap->temp_c), out, i, cap);

    // Key 9: hum_rh (optional)
    if (snap->humidity_rh > 0) {
        i += cborWriteUint8(9, out, i, cap);
        i += cborWriteFloat32(safef(snap->humidity_rh), out, i, cap);
    }

    // Key 10: pres_hpa (optional)
    if (snap->pressure_hpa > 0) {
        i += cborWriteUint8(10, out, i, cap);
        i += cborWriteFloat32(safef(snap->pressure_hpa), out, i, cap);
    }

    // Key 11: heap
    i += cborWriteUint8(11, out, i, cap);
    i += cborWriteUint32((uint32_t)snap->free_heap, out, i, cap);

    // Key 12: rssi
    i += cborWriteUint8(12, out, i, cap);
    i += cborWriteFloat32((float)snap->wifi_rssi, out, i, cap);

    // Key 13: uptime_s
    i += cborWriteUint8(13, out, i, cap);
    i += cborWriteUint32(snap->uptime_s, out, i, cap);

    // Key 14: mode
    i += cborWriteUint8(14, out, i, cap);
    i += cborWriteUint8((uint8_t)SSU_MODE, out, i, cap);

    return i;
}

bool cborDeserialize(const uint8_t* buf, size_t len, TelemetrySnapshot* out) {
    // Minimal parse: read map count, iterate key-value pairs
    // For queue replay — full CBOR decoding is rarely needed on-device
    (void)buf; (void)len; (void)out;
    // Not implemented — queue stores raw bytes for re-transmit
    return false;
}

