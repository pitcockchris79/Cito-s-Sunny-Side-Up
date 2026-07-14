/**
 *  AC voltage sensor — ZMPT101B module on ADC1_CHx.
 *  Uses RMS sampling over AC_RMS_SAMPLES with ADC_SAMPLE_INTERVAL_US.
 */
#include "sensors/voltage.h"
#include "config.h"
#include <Arduino.h>

extern "C" {

ACVoltageSensor::ACVoltageSensor(uint8_t pin, float scaling_factor, uint16_t offset_counts)
    : _pin(pin), _scaling(scaling_factor), _offset(offset_counts) {}

bool ACVoltageSensor::selfTest() {
    // Take one quick sample and check it's not all-zeros or saturated.
    int raw = analogRead(_pin);
    return raw > 0 && raw < 4095;
}

float ACVoltageSensor::readRMS() {
    uint32_t sum_sq = 0;
    uint32_t n = 0;

    uint32_t start = micros();
    while (n < AC_RMS_SAMPLES && (micros() - start) < (AC_RMS_SAMPLES * ADC_SAMPLE_INTERVAL_US * 2)) {
        int val = analogRead(_pin);
        // Centre on zero, convert to signed
        float centred = static_cast<float>(val - _offset);
        sum_sq += static_cast<uint32_t>(centred * centred);
        n++;
        delayMicroseconds(ADC_SAMPLE_INTERVAL_US);
    }

    if (n == 0) {
        _vrms = 0.0f;
        return 0.0f;
    }

    // VRMS = sqrt(mean of squared samples) × scaling factor
    _vrms = sqrtf(static_cast<float>(sum_sq) / static_cast<float>(n)) * _scaling;

    // Sanity clamp — grid-tie should be 80–280 VAC
    if (_vrms > 350.0f) _vrms = 350.0f;
    if (_vrms < 0.0f)   _vrms = 0.0f;

    return _vrms;
}

} // extern "C"
