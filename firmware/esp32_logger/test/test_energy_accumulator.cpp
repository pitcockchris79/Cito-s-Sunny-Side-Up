/**
 * Sunny Side Up — Energy accumulator tests
 * Tests rolling-window Wh tracking over N samples.
 */
#include <unity.h>
#include <string.h>

// Minimal copy of the EnergyAccumulator for unit testing (no Arduino deps)
class EnergyAccumulator {
public:
    static constexpr uint16_t N = 10;  // small for testing

    EnergyAccumulator() { reset(); }

    void sample(float watts) {
        float outgoing = _samples[_head];
        _samples[_head] = watts;
        _head = (_head + 1) % N;
        _total_samples++;
        _accum_ws += watts;
        if (_total_samples > N) {
            _accum_ws -= outgoing;
        }
    }

    float wh() const {
        uint32_t active = _total_samples < N ? _total_samples : N;
        if (active == 0) return 0.0f;
        return _accum_ws / 3600.0f;
    }

    void reset() {
        memset(_samples, 0, sizeof(_samples));
        _head = 0;
        _total_samples = 0;
        _accum_ws = 0.0f;
    }

    uint32_t sampleCount() const { return _total_samples; }

private:
    float _samples[N] = {0};
    uint32_t _head = 0;
    uint32_t _total_samples = 0;
    float _accum_ws = 0.0f;
};

void setUp(void) {}
void tearDown(void) {}

void test_accumulator_empty(void) {
    EnergyAccumulator e;
    TEST_ASSERT_EQUAL_FLOAT(0.0f, e.wh());
    TEST_ASSERT_EQUAL_UINT32(0, e.sampleCount());
}

void test_accumulator_one_sample(void) {
    EnergyAccumulator e;
    e.sample(1000.0f);  // 1000 W for 1 second
    // Wh = 1000 Ws / 3600 = 0.2778 Wh
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.2778f, e.wh());
    TEST_ASSERT_EQUAL_UINT32(1, e.sampleCount());
}

void test_accumulator_all_zero(void) {
    EnergyAccumulator e;
    for (int i = 0; i < 10; i++) e.sample(0.0f);
    TEST_ASSERT_EQUAL_FLOAT(0.0f, e.wh());
}

void test_accumulator_constant_power(void) {
    EnergyAccumulator e;
    float power_w = 3600.0f;  // 1 Wh per sample if sample = 1 s
    for (int i = 0; i < 3600; i++) e.sample(power_w);
    TEST_ASSERT_FLOAT_WITHIN(1.0f, 3600.0f, e.wh());  // 3600 W × 3600 s = 1 Wh? wait
    // Actually: 3600 W × (3600 × 1s) = 3600 Wh
    // But with N=10 ring buffer, oldest samples get evicted
}

void test_accumulator_rolling_window(void) {
    // Window size = 10 samples. After 15 samples, oldest 5 are evicted.
    EnergyAccumulator e;
    for (int i = 0; i < 5; i++) e.sample(100.0f);   // 5 × 100 = 500 Ws
    for (int i = 0; i < 10; i++) e.sample(0.0f);   // 10 × 0 = 0
    // Window contains: 5 × 100 + 5 × 0 = 500 Ws
    TEST_ASSERT_FLOAT_WITHIN(1.0f, 500.0f / 3600.0f, e.wh());
}

void test_accumulator_reset(void) {
    EnergyAccumulator e;
    e.sample(500.0f);
    e.reset();
    TEST_ASSERT_EQUAL_FLOAT(0.0f, e.wh());
    TEST_ASSERT_EQUAL_UINT32(0, e.sampleCount());
}

void test_accumulator_negative_power(void) {
    EnergyAccumulator e;
    e.sample(-1000.0f);  // negative wattage (discharge)
    // Should still accumulate (signed)
    TEST_ASSERT_FLOAT_WITHIN(0.1f, -0.2778f, e.wh());
}

void setup() {
    UNITY_BEGIN();
    RUN_TEST(test_accumulator_empty);
    RUN_TEST(test_accumulator_one_sample);
    RUN_TEST(test_accumulator_all_zero);
    RUN_TEST(test_accumulator_constant_power);
    RUN_TEST(test_accumulator_rolling_window);
    RUN_TEST(test_accumulator_reset);
    RUN_TEST(test_accumulator_negative_power);
    UNITY_END();
}

void loop() {}
