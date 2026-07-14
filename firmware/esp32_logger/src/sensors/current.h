/**
 * =============================================================================
 *  Sunny Side Up — AC/DC current sensor (SCT-013 or ACS712)
 * =============================================================================
 *
 *  SCT-013-030 (default):
 *    Ratio 30 A : 30 mA → 1000:1
 *    Burden resistor 33 Ω → V_rms_burden = I_rms × 0.030 × 33
 *    I_rms = V_burden / (0.030 × 33)
 *
 *  ACS712-30A (hall-effect alternative, compile-time select in config.h):
 *    Sensitivity 66 mV/A, zero-point 2.5 V (at 0 A)
 *    I_amps = (V_read − 2.5 V) / 0.066 V
 */
#ifndef SSU_CURRENT_H
#define SSU_CURRENT_H

#include <stdint.h>

// Compile-time sensor type — set in config.h
//   0 = SCT-013-030  (CT clamp, passive)
//   1 = ACS712-30A   (hall-effect, active)

#ifndef SSU_CURRENT_SENSOR_TYPE
#define SSU_CURRENT_SENSOR_TYPE 0
#endif

class CurrentSensor {
public:
    CurrentSensor(uint8_t pin);

    /** Perform one blocking RMS sample and return I_RMS in amps. */
    float readRMS();

    bool selfTest();

    float lastIRMS() const { return _irms; }

private:
    uint8_t  _pin;
    float    _irms = 0.0f;
};

#endif // SSU_CURRENT_H
