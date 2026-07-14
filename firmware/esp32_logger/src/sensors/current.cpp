/**
 *  AC/DC current sensor — SCT-013-030 or ACS712-30A.
 */
#include "sensors/current.h"
#include "config.h"
#include <Arduino.h>
#include <math.h>

extern "C" {

CurrentSensor::CurrentSensor(uint8_t pin) : _pin(pin) {}

bool CurrentSensor::selfTest() {
    int raw = analogRead(_pin);
    return raw > 0 && raw < 4095;
}

float CurrentSensor::readRMS() {
    uint32_t sum_sq = 0;
    uint16_t n = 0;

    uint32_t start = micros();
    while (n < AC_RMS_SAMPLES && (micros() - start) < (AC_RMS_SAMPLES * ADC_SAMPLE_INTERVAL_US * 2)) {
        int val = analogRead(_pin);
        sum_sq += static_cast<uint32_t>(val * val);
        n++;
        delayMicroseconds(ADC_SAMPLE_INTERVAL_US);
    }

    if (n == 0) {
        _irms = 0.0f;
        return 0.0f;
    }

#if SSU_CURRENT_SENSOR_TYPE == 0
    // --- SCT-013-030 (CT clamp) ---
    // ADC counts → burden voltage: V_burden = counts × (3.3 / 4095)
    // I_primary = V_burden / (SCT_ratio × burden_R) = V_burden / (0.030 × 33)
    float v_burden_rms = sqrtf(static_cast<float>(sum_sq) / static_cast<float>(n)) * (3.3f / 4095.0f);
    _irms = v_burden_rms / (SCT_SENSITIVITY * SCT_BURDEN_R);

#elif SSU_CURRENT_SENSOR_TYPE == 1
    // --- ACS712-30A (Hall-effect) ---
    // Offset: 2048 counts = 2.5 V; Sensitivity: 66 mV/A
    float counts_rms = sqrtf(static_cast<float>(sum_sq) / static_cast<float>(n));
    float v_rms = counts_rms * (3.3f / 4095.0f);
    // Remove 2.5 V zero-point
    float i_amps = (v_rms - 2.5f) / ACS712_SENSITIVITY;
    _irms = fabsf(i_amps);   // bidirectional sensor → use absolute value

#else
    _irms = 0.0f;
#endif

    // Sanity clamp — 0–200 A range for residential CT clamp
    if (_irms > 200.0f) _irms = 200.0f;
    if (_irms < 0.0f)   _irms = 0.0f;

    return _irms;
}

} // extern "C"
