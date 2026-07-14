/**
 * =============================================================================
 *  Sunny Side Up — Exponential backoff helper
 * =============================================================================
 */
#ifndef SSU_BACKOFF_H
#define SSU_BACKOFF_H

#include <stdint.h>

/**
 * Exponential backoff with fixed cap.
 *
 *    delay_ms = min(cap_ms, initial_ms × 2^attempt)
 *
 * Call reset() to start fresh.
 */
class BackoffHelper {
public:
    BackoffHelper(uint32_t initial_ms, uint32_t cap_ms);

    /**
     * Returns true when the backoff window has elapsed AND increments
     * the attempt counter.  Call once per retry decision point.
     */
    bool shouldRetry();

    /** Reset to initial state (e.g., after successful connection). */
    void reset();

    uint32_t currentDelay() const { return _delay_ms; }
    uint8_t  attemptCount() const { return _attempts; }

private:
    uint32_t _initial_ms;
    uint32_t _cap_ms;
    uint32_t _delay_ms;
    uint8_t  _attempts = 0;
    uint32_t _last_retry_ts = 0;
};

#endif // SSU_BACKOFF_H
