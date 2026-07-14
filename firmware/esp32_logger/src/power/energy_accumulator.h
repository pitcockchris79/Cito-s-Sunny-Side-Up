/**
 * =============================================================================
 *  Sunny Side Up — Energy accumulator (Wh tracking)
 * =============================================================================
 *
 *  Accumulates watt-seconds from instantaneous power samples.
 *  Converts to Wh (watt-hours) on demand.
 *
 *  Thread-safe: call sample() at a fixed interval (e.g. every second).
 */
#ifndef SSU_ENERGY_ACCUMULATOR_H
#define SSU_ENERGY_ACCUMULATOR_H

#include <stdint.h>
#include "config.h"

/**
 * Rolling-window energy accumulator.
 *
 *  sample()  — add one power reading (watts), advancing the window.
 *  wh()      — return accumulated Wh in the current window.
 *  reset()   — zero the accumulator (e.g., on day boundary).
 */
class EnergyAccumulator {
public:
    EnergyAccumulator();

    /** Add a power sample (in watts) with assumed sample interval of 1 s. */
    void sample(float watts);

    /** Return accumulated energy in Wh. */
    float wh() const;

    /** Reset all counters to zero. */
    void reset();

    uint32_t sampleCount() const { return _total_samples; }

private:
    // Ring buffer for instantaneous power samples
    static constexpr uint32_t N = (ENERGY_WINDOW_SAMPLES > 0
                                       ? ENERGY_WINDOW_SAMPLES
                                       : 86400u);
    float _samples[N] = {0};
    uint32_t _head = 0;        // next write position
    uint32_t _total_samples = 0;
    float    _accum_ws = 0.0f; // accumulated watt-seconds
};

#endif // SSU_ENERGY_ACCUMULATOR_H
