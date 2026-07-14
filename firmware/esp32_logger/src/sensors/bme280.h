/**
 * =============================================================================
 *  Sunny Side Up — BME280 I2C environmental sensor (optional)
 * =============================================================================
 *  Requires the Adafruit BME280 Library.
 *  Powered on I2C (GPIO8 SDA, GPIO9 SCL) when BME280_ENABLED is set.
 */
#ifndef SSU_BME280_H
#define SSU_BME280_H

#include <stdint.h>

// Enable/disable at compile-time (set in config.h or build_flags)
#ifndef BME280_ENABLED
#define BME280_ENABLED 0
#endif

struct BME280Data {
    float temperature_c;   // °C
    float humidity_rh;      // %RH
    float pressure_hpa;     // hPa
};

class BME280Sensor {
public:
    BME280Sensor();

    /** Call once in setup(). Returns false if hardware not detected. */
    bool begin();

    /** Read all three values. Call periodically (min ~1 s). */
    BME280Data read();

    float lastTemperature() const { return _data.temperature_c; }
    float lastHumidity()   const { return _data.humidity_rh; }
    float lastPressure()    const { return _data.pressure_hpa; }

private:
    BME280Data _data = {20.0f, 50.0f, 1013.25f};
};

#endif // SSU_BME280_H
