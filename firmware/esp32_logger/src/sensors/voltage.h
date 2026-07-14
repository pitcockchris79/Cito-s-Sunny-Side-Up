/**
 * =============================================================================
 *  Sunny Side Up — AC voltage sensor (ZMPT101B)
 * =============================================================================
 */
#ifndef SSU_VOLTAGE_H
#define SSU_VOLTAGE_H

#include <stdint.h>

class ACVoltageSensor {
public:
    ACVoltageSensor(uint8_t pin, float scaling_factor, uint16_t offset_counts);

    /** Perform one blocking RMS sample and return VRMS in volts. */
    float readRMS();

    /** Quick status check — returns true if ADC is responding. */
    bool selfTest();

    float lastVRMS() const { return _vrms; }

private:
    uint8_t  _pin;
    float    _scaling;
    uint16_t _offset;
    float    _vrms = 0.0f;
};

#endif // SSU_VOLTAGE_H
