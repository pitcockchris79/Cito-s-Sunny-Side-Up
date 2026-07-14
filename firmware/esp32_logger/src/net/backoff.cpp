/**
 *  Exponential backoff helper.
 */
#include "net/backoff.h"
#include <Arduino.h>

extern "C" {

BackoffHelper::BackoffHelper(uint32_t initial_ms, uint32_t cap_ms)
    : _initial_ms(initial_ms), _cap_ms(cap_ms), _delay_ms(initial_ms) {}

bool BackoffHelper::shouldRetry() {
    uint32_t now = millis();
    if (now - _last_retry_ts >= _delay_ms) {
        // Window elapsed — count this attempt
        _attempts++;
        // Next delay = min(cap, initial × 2^attempts)
        uint32_t next = _initial_ms;
        for (uint8_t i = 0; i < _attempts && next < _cap_ms; i++) {
            next *= 2;
        }
        if (next > _cap_ms) next = _cap_ms;
        _delay_ms = next;
        _last_retry_ts = now;
        return true;
    }
    return false;
}

void BackoffHelper::reset() {
    _attempts = 0;
    _delay_ms = _initial_ms;
    _last_retry_ts = 0;
}

} // extern "C"
