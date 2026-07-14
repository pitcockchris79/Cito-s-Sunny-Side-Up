/**
 * Sunny Side Up — mDNS hostname generation tests
 * Verifies Sunny-Setup-<chipid> format.
 */
#include <unity.h>
#include <stdio.h>
#include <string.h>

// Minimal version of apSSIDFromChipID logic (no ESP32 HW dependency)
static void apSSIDFromChipID(char* buf, size_t buflen, const uint8_t* mac) {
    snprintf(buf, buflen, "Sunny-Setup-%02X%02X%02X", mac[3], mac[4], mac[5]);
}

void setUp(void) {}
void tearDown(void) {}

void test_mdns_hostname_format_valid(void) {
    char buf[32];
    uint8_t mac[6] = {0xA4, 0xCF, 0x12, 0xDE, 0xAD, 0xBE};

    apSSIDFromChipID(buf, sizeof(buf), mac);

    TEST_ASSERT_TRUE(strncmp(buf, "Sunny-Setup-", 13) == 0);
    TEST_ASSERT_EQUAL_STRING("Sunny-Setup-DEADBEEF", buf);
}

void test_mdns_hostname_all_zeros(void) {
    char buf[32];
    uint8_t mac[6] = {0};

    apSSIDFromChipID(buf, sizeof(buf), mac);
    TEST_ASSERT_EQUAL_STRING("Sunny-Setup-000000", buf);
}

void test_mdns_hostname_all_ff(void) {
    char buf[32];
    uint8_t mac[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

    apSSIDFromChipID(buf, sizeof(buf), mac);
    TEST_ASSERT_EQUAL_STRING("Sunny-Setup-FFFFFF", buf);
}

void test_mdns_hostname_buffer_exactly_right_size(void) {
    // Buffer exactly as long as the output + null
    char buf[25];  // "Sunny-Setup-XXXXXXXX" = 24 chars + null
    uint8_t mac[6] = {0xA4, 0xCF, 0x12, 0x12, 0x34, 0x56};

    apSSIDFromChipID(buf, sizeof(buf), mac);
    TEST_ASSERT_TRUE(strlen(buf) == 24);
    TEST_ASSERT_EQUAL_CHAR('\0', buf[24]);
}

void test_mdns_hostname_buffer_one_too_small(void) {
    // Buffer 1 byte too short — should still not overflow (snprintf truncates)
    char buf[24];
    uint8_t mac[6] = {0xA4, 0xCF, 0x12, 0x12, 0x34, 0x56};

    apSSIDFromChipID(buf, sizeof(buf), mac);
    // Just check it doesn't crash and is null-terminated
    TEST_ASSERT_TRUE(strlen(buf) <= 24);
    TEST_ASSERT_EQUAL_CHAR('\0', buf[strlen(buf)]);
}

void test_mdns_hostname_suffix_only(void) {
    // Only the last 3 bytes of MAC matter (bytes [3,4,5])
    char buf1[32], buf2[32];
    uint8_t mac1[6] = {0x00, 0x00, 0x00, 0xAA, 0xBB, 0xCC};
    uint8_t mac2[6] = {0xFF, 0xFF, 0xFF, 0xAA, 0xBB, 0xCC};

    apSSIDFromChipID(buf1, sizeof(buf1), mac1);
    apSSIDFromChipID(buf2, sizeof(buf2), mac2);

    TEST_ASSERT_EQUAL_STRING(buf1, buf2);  // same suffix despite different OUI
}

void setup() {
    UNITY_BEGIN();
    RUN_TEST(test_mdns_hostname_format_valid);
    RUN_TEST(test_mdns_hostname_all_zeros);
    RUN_TEST(test_mdns_hostname_all_ff);
    RUN_TEST(test_mdns_hostname_buffer_exactly_right_size);
    RUN_TEST(test_mdns_hostname_buffer_one_too_small);
    RUN_TEST(test_mdns_hostname_suffix_only);
    UNITY_END();
}

void loop() {}
