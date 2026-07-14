/**
 * =============================================================================
 *  Sunny Side Up — DS18B20 temperature sensor (1-Wire)
 * =============================================================================
 */
#ifndef SSU_TEMPERATURE_H
#define SSU_TEMPERATURE_H

#include <stdint.h>

class TemperatureSensor {
public:
    TemperatureSensor(uint8_t pin);

    /** Begin the bus (call once in setup). Returns false if no device found. */
    bool begin();

    /** Trigger a conversion and wait for result. Returns temperature in °C. */
    float readCelsius();

    float lastCelsius() const { return _temp_c; }

private:
    uint8_t  _pin;
    float    _temp_c = 25.0f;
};

#endif // SSU_TEMPERATURE_H
