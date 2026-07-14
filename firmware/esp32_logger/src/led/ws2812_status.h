/**
 * =============================================================================
 *  Sunny Side Up — WS2812B status LED driver
 * =============================================================================
 */
#ifndef SSU_WS2812_STATUS_H
#define SSU_WS2812_STATUS_H

#include <stdint.h>

enum class StatusLed {
    OFF,
    GREEN,     // Wi-Fi connected, transmitting
    BLUE,      // Wi-Fi AP mode active
    YELLOW,    // Idle / low power warning
    RED,       // Error / no connection
    WHITE,     // Booting
    CYAN,      // Transmitting
    MAGENTA,   // Queue draining (offline records)
};

/**
 * WS2812Status — drives a single WS2812B pixel on GPIO48.
 */
class WS2812Status {
public:
    WS2812Status(uint8_t pin);

    /** Initialise the NeoPixel object and show OFF. */
    void begin();

    /** Set colour immediately. */
    void set(StatusLed colour);

    /** Blink the LED for `on_ms` / `off_ms` for `count` times. */
    void blink(StatusLed colour, uint32_t on_ms, uint32_t off_ms, uint8_t count = 1);

    /** Pulse animation — call every loop iteration. */
    void loop();

    /** Convenience: set based on Wi-Fi state. */
    void setFromWifi(bool connected, bool ap_mode, bool tx_active);

private:
    uint8_t _pin;
    StatusLed _current = StatusLed::OFF;
    uint32_t _blink_end_ms = 0;
    StatusLed _blink_colour = StatusLed::OFF;
    uint8_t  _blink_count  = 0;
    bool     _blink_state  = false;  // false = off, true = colour
};

#endif // SSU_WS2812_STATUS_H
