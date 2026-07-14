/**
 *  DS18B20 temperature sensor via OneWire + DallasTemperature.
 */
#include "sensors/temperature.h"
#include "config.h"
#include <Arduino.h>
#include <OneWire.h>
#include <DallasTemperature.h>

static OneWire*     _oneWire     = nullptr;
static DallasTemperature* _dallas = nullptr;
static bool          _initialized = false;

extern "C" {

TemperatureSensor::TemperatureSensor(uint8_t pin) : _pin(pin) {}

bool TemperatureSensor::begin() {
    if (_initialized) return true;
    _oneWire = new OneWire(PIN_DS18B20);
    _dallas  = new DallasTemperature(_oneWire);
    _dallas->begin();
    _dallas->setResolution(DS18B20_RESOLUTION);
    _initialized = true;
    return _dallas->getDeviceCount() > 0;
}

float TemperatureSensor::readCelsius() {
    if (!_initialized) return _temp_c;

    _dallas->requestTemperatures();
    // Wait for conversion at current resolution
    delay(DS18B20_READ_INTERVAL_MS);

    float t = _dallas->getTempCByIndex(0);
    // DEVICE_DISCONNECTED_C = -127.0
    if (t != -127.0f && t != 85.0f) {
        _temp_c = t;
    }
    return _temp_c;
}

} // extern "C"
