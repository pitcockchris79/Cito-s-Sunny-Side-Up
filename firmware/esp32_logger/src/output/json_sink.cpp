/**
 *  JSON telemetry sink — ArduinoJson v7.
 */
#include "output/json_sink.h"
#include "config.h"
#include "power/mode.h"
#include <ArduinoJson.h>
#include <string.h>

size_t jsonSerialize(const TelemetrySnapshot* snap, char* out, size_t out_capacity) {
    if (!snap || !out || out_capacity == 0) return 0;

    // Zero-alloc stack-based document (512 bytes for a typical telemetry record)
    StaticJsonDocument<512> doc;

    doc["ts"]       = static_cast<uint32_t>(millis());  // ms since boot
    doc["uptime_s"] = snap->uptime_s;
    doc["mode"]     = SSU_MODE_STR;

    // AC metrics
    doc["ac_v"]  = isfinite(snap->ac_voltage)  ? snap->ac_voltage  : 0.0f;
    doc["ac_i"]  = isfinite(snap->ac_current)  ? snap->ac_current  : 0.0f;
    doc["ac_w"]  = isfinite(snap->ac_power_w)  ? snap->ac_power_w  : 0.0f;

    // DC bus metrics
    doc["dc_v"]  = isfinite(snap->dc_voltage)  ? snap->dc_voltage  : 0.0f;
    doc["dc_w"]  = isfinite(snap->dc_power_w)  ? snap->dc_power_w  : 0.0f;

    // Overall system
    doc["eff"]   = isfinite(snap->efficiency_pct) ? snap->efficiency_pct : 0.0f;
    doc["wh"]    = isfinite(snap->energy_wh)     ? snap->energy_wh     : 0.0f;

    // Temperature
    doc["temp_c"] = isfinite(snap->temp_c) ? snap->temp_c : 0.0f;
    if (snap->humidity_rh > 0) {
        doc["hum_rh"]    = isfinite(snap->humidity_rh)  ? snap->humidity_rh  : 0.0f;
        doc["pres_hpa"]  = isfinite(snap->pressure_hpa) ? snap->pressure_hpa : 0.0f;
    }

    // System health
    doc["heap"] = snap->free_heap;
    doc["rssi"] = snap->wifi_rssi;

    return serializeJson(doc, out, out_capacity);
}

