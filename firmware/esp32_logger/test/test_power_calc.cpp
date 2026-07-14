/**
 * Sunny Side Up — Power calculation tests
 * Pure logic: V × A guard against NaN / Infinity.
 */
#include <unity.h>
#include <math.h>

static inline float safePower(float v, float a) {
    if (!isfinite(v) || !isfinite(a)) return 0.0f;
    return v * a;
}

void setUp(void) {}
void tearDown(void) {}

void test_safePower_normal(void) {
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 1200.0f, safePower(120.0f, 10.0f));
}

void test_safePower_zero_voltage(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(0.0f, 10.0f));
}

void test_safePower_zero_current(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(120.0f, 0.0f));
}

void test_safePower_both_zero(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(0.0f, 0.0f));
}

void test_safePower_NaN_voltage(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(NAN, 10.0f));
}

void test_safePower_NaN_current(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(120.0f, NAN));
}

void test_safePower_Inf_voltage(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(INFINITY, 10.0f));
}

void test_safePower_Inf_current(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(120.0f, INFINITY));
}

void test_safePower_NegInf(void) {
    TEST_ASSERT_EQUAL_FLOAT(0.0f, safePower(-INFINITY, 10.0f));
}

void test_safePower_small_valid(void) {
    // Sub-threshold values should still compute (filtering happens at a higher layer)
    TEST_ASSERT_FLOAT_WITHIN(0.0001f, 0.001f, safePower(0.1f, 0.01f));
}

void test_efficiency_clamp_under(void) {
    float ac_w = 800.0f;
    float dc_w = 1000.0f;
    float eff = (dc_w > 0.0f) ? (ac_w / dc_w) * 100.0f : 0.0f;
    if (eff > 100.0f) eff = 100.0f;
    TEST_ASSERT_EQUAL_FLOAT(80.0f, eff);
}

void test_efficiency_clamp_over(void) {
    float ac_w = 1200.0f;
    float dc_w = 1000.0f;
    float eff = (dc_w > 0.0f) ? (ac_w / dc_w) * 100.0f : 0.0f;
    if (eff > 100.0f) eff = 100.0f;
    TEST_ASSERT_EQUAL_FLOAT(100.0f, eff);
}

void test_efficiency_zero_dc(void) {
    float ac_w = 500.0f;
    float dc_w = 0.0f;
    float eff = (dc_w > 0.0f) ? (ac_w / dc_w) * 100.0f : 0.0f;
    TEST_ASSERT_EQUAL_FLOAT(0.0f, eff);
}

void setup() {
    UNITY_BEGIN();
    RUN_TEST(test_safePower_normal);
    RUN_TEST(test_safePower_zero_voltage);
    RUN_TEST(test_safePower_zero_current);
    RUN_TEST(test_safePower_both_zero);
    RUN_TEST(test_safePower_NaN_voltage);
    RUN_TEST(test_safePower_NaN_current);
    RUN_TEST(test_safePower_Inf_voltage);
    RUN_TEST(test_safePower_Inf_current);
    RUN_TEST(test_safePower_NegInf);
    RUN_TEST(test_safePower_small_valid);
    RUN_TEST(test_efficiency_clamp_under);
    RUN_TEST(test_efficiency_clamp_over);
    RUN_TEST(test_efficiency_zero_dc);
    UNITY_END();
}

void loop() {}
