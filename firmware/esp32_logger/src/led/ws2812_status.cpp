/**
 *  WS2812B status LED driver.
 */
#include "led/ws2812_status.h"
#include <Adafruit_NeoPixel.h>

static Adafruit_NeoPixel* s_strip = nullptr;

extern "C" {

// Map StatusLed enum → 24-bit GRB
static uint32_t colourToGRB(StatusLed c) {
    switch (c) {
        case StatusLed::OFF:     return 0x000000;
        case StatusLed::GREEN:   return 0x00FF00;
        case StatusLed::BLUE:   return 0x0000FF;
        case StatusLed::YELLOW: return 0xFFFF00;
        case StatusLed::RED:    return 0xFF0000;
        case StatusLed::WHITE:  return 0xFFFFFF;
        case StatusLed::CYAN:   return 0x00FFFF;
        case StatusLed::MAGENTA:return 0xFF00FF;
        default:                return 0x000000;
    }
}

WS2812Status::WS2812Status(uint8_t pin) : _pin(pin) {}

void WS2812Status::begin() {
    s_strip = new Adafruit_NeoPixel(1, _pin, NEO_GRB + NEO_KHZ800);
    s_strip->begin();
    set(StatusLed::WHITE);  // booting
}

void WS2812Status::set(StatusLed colour) {
    _current = colour;
    if (s_strip) {
        s_strip->setPixelColor(0, colourToGRB(colour));
        s_strip->show();
    }
}

void WS2812Status::blink(StatusLed colour, uint32_t on_ms, uint32_t off_ms, uint8_t count) {
    _blink_colour = colour;
    _blink_end_ms = millis() + on_ms;
    _blink_count  = count;
    _blink_state  = true;
    set(colour);
}

void WS2812Status::loop() {
    if (_blink_count == 0) return;

    uint32_t now = millis();
    if (_blink_state && now >= _blink_end_ms) {
        set(StatusLed::OFF);
        _blink_state = false;
        // Compute next blink time after off_ms — simplified: just end
        _blink_count--;
    }
}

} // extern "C"
