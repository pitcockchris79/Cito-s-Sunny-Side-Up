/**
 * =============================================================================
 *  Sunny Side Up — CBOR telemetry sink
 * =============================================================================
 *
 *  Encodes telemetry as CBOR for bandwidth-efficient transmission.
 *  Auto-falls back to JSON on 415 response from server.
 *
 *  CBOR map keys (integers to save bytes):
 *    0 → ts        (unsigned 64-bit)
 *    1 → ac_v      (float → 32-bit)
 *    2 → ac_i      (float → 32-bit)
 *    3 → ac_w      (float → 32-bit)
 *    4 → dc_v      (float → 32-bit)
 *    5 → dc_w      (float → 32-bit)
 *    6 → eff       (float → 32-bit)
 *    7 → wh        (float → 32-bit)
 *    8 → temp_c    (float → 32-bit)
 *    9 → hum_rh    (float → 32-bit, 0 = absent)
 *   10 → pres_hpa  (float → 32-bit, 0 = absent)
 *   11 → heap      (unsigned 32-bit)
 *   12 → rssi      (signed 16-bit)
 *   13 → uptime_s  (unsigned 32-bit)
 *   14 → mode      (unsigned 8-bit)
 */
#ifndef SSU_CBOR_SINK_H
#define SSU_CBOR_SINK_H

#include <stdint.h>
#include <cstddef>
#include "output/json_sink.h"

/**
 * Encode a telemetry snapshot into CBOR.
 *
 * @param snap       Pointer to snapshot to encode
 * @param out        Output buffer
 * @param capacity   Buffer capacity in bytes
 * @return Number of bytes written; 0 on error
 */
size_t cborSerialize(const TelemetrySnapshot* snap, uint8_t* out, size_t capacity);

/**
 * Decode CBOR back into a snapshot (for queue replay).
 * Only decodes fields that are present; leaves others unchanged.
 *
 * @return true on success, false if buffer is invalid CBOR
 */
bool cborDeserialize(const uint8_t* buf, size_t len, TelemetrySnapshot* out);

#endif // SSU_CBOR_SINK_H
