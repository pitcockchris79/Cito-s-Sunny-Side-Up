/**
 *  Energy accumulator — rolling-window Wh tracker.
 */
#include "power/energy_accumulator.h"
#include "config.h"
#include <string.h>

extern "C" {

EnergyAccumulator::EnergyAccumulator() {
    // zero-init is guaranteed by static storage
}

void EnergyAccumulator::sample(float watts) {
    // Replace the oldest sample in the ring buffer
    float outgoing = _samples[_head];
    _samples[_head] = watts;

    // Advance head
    _head = (_head + 1) % N;
    _total_samples++;

    // Accumulate watt-seconds assuming 1 s sample interval
    _accum_ws += watts;

    // Subtract the outgoing sample if the buffer is full
    if (_total_samples > N) {
        _accum_ws -= outgoing;
    }
}

float EnergyAccumulator::wh() const {
    // Convert watt-seconds → watt-hours
    // If buffer is not yet full, use actual sample count
    uint32_t active = _total_samples < N ? _total_samples : N;
    if (active == 0) return 0.0f;
    return _accum_ws / 3600.0f;
}

void EnergyAccumulator::reset() {
    memset(_samples, 0, sizeof(_samples));
    _head = 0;
    _total_samples = 0;
    _accum_ws = 0.0f;
}

} // extern "C"
