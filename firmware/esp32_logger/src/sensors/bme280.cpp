/**
 *  BME280 I2C environmental sensor.
 */
#include "sensors/bme280.h"
#include "config.h"
#include <Arduino.h>
#include <Adafruit_BME280.h>

static Adafruit_BME280* _bme = nullptr;

extern "C" {

BME280Sensor::BME280Sensor() {}

bool BME280Sensor::begin() {
#if BME280_ENABLED == 0
    (void)_data;
    return false;
#else
    _bme = new Adafruit_BME280();
    bool ok = _bme->begin();
    if (ok) {
        _bme->setSampling(Adafruit_BME280::MODE_NORMAL,
                          Adafruit_BME280::SAMPLING_X1,
                          Adafruit_BME280::SAMPLING_X1,
                          Adafruit_BME280::SAMPLING_X1,
                          Adafruit_BME280::SAMPLING_X1);
    }
    return ok;
#endif
}

BME280Data BME280Sensor::read() {
#if BME280_ENABLED == 0
    return _data;
#else
    if (!_bme) return _data;
    _data.temperature_c = _bme->readTemperature();
    _data.humidity_rh   = _bme->readHumidity();
    _data.pressure_hpa  = _bme->readPressure() / 100.0f;
    return _data;
#endif
}

} // extern "C"
