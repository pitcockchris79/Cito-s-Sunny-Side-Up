/**
 * Sunny Side Up — Exponential backoff tests
 * Deterministic: verifies sequence 1s → 2s → 4s → 8s → 16s → 32s → 60s(cap).
 */
#include <unity.h>
#include <stdint.h>

// Minimal BackoffHelper for unit testing
class BackoffHelper {
public:
    BackoffHelper(uint32_t initial_ms, uint32_t cap_ms)
        : _initial_ms(initial_ms), _cap_ms(cap_ms), _delay_ms(initial_ms) {}

    bool shouldRetry(uint32_t now) {
        if (now - _last_retry_ts >= _delay_ms) {
            _attempts++;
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

    void reset() {
        _attempts = 0;
        _delay_ms = _initial_ms;
        _last_retry_ts = 0;
    }

    uint32_t currentDelay() const { return _delay_ms; }
    uint8_t  attemptCount()  const { return _attempts; }

private:
    uint32_t _initial_ms;
    uint32_t _cap_ms;
    uint32_t _delay_ms;
    uint8_t  _attempts = 0;
    uint32_t _last_retry_ts = 0;
};

void setUp(void) {}
void tearDown(void) {}

void test_backoff_sequence(void) {
    BackoffHelper b(1000, 60000);  // 1 s initial, 60 s cap
    uint32_t now = 0;

    // Attempt 1: 1s window
    TEST_ASSERT_TRUE(b.shouldRetry(now += 1000));
    TEST_ASSERT_EQUAL_UINT8(1, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(2000, b.currentDelay());  // next = 2s

    // Attempt 2: 2s window
    TEST_ASSERT_TRUE(b.shouldRetry(now += 2000));
    TEST_ASSERT_EQUAL_UINT8(2, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(4000, b.currentDelay());

    // Attempt 3: 4s window
    TEST_ASSERT_TRUE(b.shouldRetry(now += 4000));
    TEST_ASSERT_EQUAL_UINT8(3, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(8000, b.currentDelay());

    // Attempt 4: 8s window
    TEST_ASSERT_TRUE(b.shouldRetry(now += 8000));
    TEST_ASSERT_EQUAL_UINT8(4, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(16000, b.currentDelay());

    // Attempt 5: 16s window
    TEST_ASSERT_TRUE(b.shouldRetry(now += 16000));
    TEST_ASSERT_EQUAL_UINT8(5, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(32000, b.currentDelay());

    // Attempt 6: 32s window
    TEST_ASSERT_TRUE(b.shouldRetry(now += 32000));
    TEST_ASSERT_EQUAL_UINT8(6, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(60000, b.currentDelay()); // capped at 60s

    // Attempt 7+: stays at cap
    for (int i = 0; i < 3; i++) {
        uint32_t prev = b.currentDelay();
        TEST_ASSERT_TRUE(b.shouldRetry(now += prev));
        TEST_ASSERT_EQUAL_UINT32(60000, b.currentDelay()); // still capped
    }
}

void test_backoff_not_ready_yet(void) {
    BackoffHelper b(1000, 60000);
    uint32_t now = 0;

    TEST_ASSERT_TRUE(b.shouldRetry(now += 1000));  // 1s elapsed → ready
    TEST_ASSERT_FALSE(b.shouldRetry(now += 500));   // only 500ms of 2s window → not ready
    TEST_ASSERT_TRUE(b.shouldRetry(now += 1500));   // total 2s elapsed → ready
}

void test_backoff_reset(void) {
    BackoffHelper b(1000, 60000);
    uint32_t now = 0;

    b.shouldRetry(now += 1000);
    b.shouldRetry(now += 2000);
    TEST_ASSERT_EQUAL_UINT8(2, b.attemptCount());

    b.reset();
    TEST_ASSERT_EQUAL_UINT8(0, b.attemptCount());
    TEST_ASSERT_EQUAL_UINT32(1000, b.currentDelay());
    TEST_ASSERT_TRUE(b.shouldRetry(now += 1000));  // back to 1s
}

void test_backoff_cap_prevents_exponential_blowup(void) {
    BackoffHelper b(1000, 60000);
    uint32_t now = 0;

    // Simulate many failures
    for (int i = 0; i < 20; i++) {
        b.shouldRetry(now += b.currentDelay());
    }
    TEST_ASSERT_EQUAL_UINT32(60000, b.currentDelay());  // never exceeds cap
}

void setup() {
    UNITY_BEGIN();
    RUN_TEST(test_backoff_sequence);
    RUN_TEST(test_backoff_not_ready_yet);
    RUN_TEST(test_backoff_reset);
    RUN_TEST(test_backoff_cap_prevents_exponential_blowup);
    UNITY_END();
}

void loop() {}
