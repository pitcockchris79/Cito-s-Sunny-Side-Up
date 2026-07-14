/**
 * =============================================================================
 *  Sunny Side Up — JSON telemetry sink
 * =============================================================================
 *
 *  Encodes telemetry into JSON using ArduinoJson v7.
 */
#ifndef SSU_JSON_SINK_H
#define SSU_JSON_SINK_H

#include <cstddef>
#include <cstdint>

/**
 * Telemetry snapshot — filled by the main loop before serialisation.
 */
struct TelemetrySnapshot {
    // Raw sensor values
    float ac_voltage;
    float ac_current;
    float dc_voltage;

    // Derived
    float ac_power_w;
    float dc_power_w;
    float efficiency_pct;

    // Energy
    float energy_wh;

    // Temperature
    float temp_c;
    float humidity_rh;    // BME280, 0 if not present
    float pressure_hpa;   // BME280, 0 if not present

    // Metadata
    uint32_t uptime_s;
    uint32_t free_heap;
    float    wifi_rssi;
    uint8_t  mode;        // SSU_MODE value
};

/**
 * Serialize a telemetry snapshot to a JSON string.
 * Returns the number of bytes written (excluding null terminator).
 */
size_t jsonSerialize(const TelemetrySnapshot* snap, char* out, size_t out_capacity);

#endif // SSU_JSON_SINK_H
