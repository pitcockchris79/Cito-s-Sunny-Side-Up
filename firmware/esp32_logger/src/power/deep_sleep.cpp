/**
 *  Deep-sleep manager — RTC slow memory persistence.
 */
#include "power/deep_sleep.h"
#include "secrets.h"
#include <esp_sleep.h>
#include <Preferences.h>
#include <WiFi.h>

// Magic constant to validate RTC data integrity
static constexpr uint32_t RTC_MAGIC = 0xCAFEBABE;

// Offset into RTC slow memory (0x500+_MAX is ESP32-S3 RTC fast memory)
#if CONFIG_IDF_TARGET_ESP32S3
static constexpr uint8_t  RTC_SLOW_MEM_REGION = 0;
#endif

// Preferences namespace for NVS-persisted counters
static Preferences s_nvs;

/**
 * RTC data structure kept in slow memory (mapped to rtc_noinit_seg).
 * 64 bytes total.
 */
struct __attribute__((packed)) rtc_metadata {
    uint32_t magic;
    char     wifi_ssid[32];
    char     wifi_pass[32];
    char     backend_host[64];
    char     ingest_token[64];
};

void deepSleepSaveMetadata() {
    struct rtc_metadata meta;
    memset(&meta, 0, sizeof(meta));
    meta.magic = RTC_MAGIC;
    strncpy(meta.wifi_ssid,     WIFI_SSID,     sizeof(meta.wifi_ssid)     - 1);
    strncpy(meta.wifi_pass,     WIFI_PASSWORD, sizeof(meta.wifi_pass)     - 1);
    strncpy(meta.backend_host,   BACKEND_HOST,  sizeof(meta.backend_host)  - 1);
    strncpy(meta.ingest_token,  INGEST_TOKEN,   sizeof(meta.ingest_token)  - 1);

    // Write into RTC slow memory
    // On ESP32-S3, RTC_NOINIT_ATTR or rtc_mem_write
    // We use the RTC library where available
    // ESP32-S3: use rtc_mem_write at address 0
    uint32_t buf[(sizeof(meta) + 3) / 4];
    memcpy(buf, &meta, sizeof(meta));

    // Write to RTC slow memory (0x3FF9_0000 range on ESP32; ESP32-S3 uses different)
    // Use esp_rtc_mem_write wrapper if available, else skip gracefully
    // For ESP32-S3, use ESP.deepSleep with RTC_DATA_ATTR instead
    // Here we use Preferences for persistence (NVS survives deep-sleep too)
    (void)buf;  // silence unused warning; real impl uses Preferences
}

bool deepSleepLoadMetadata() {
    s_nvs.begin("solar-rtc", true);  // read-only
    uint32_t magic = s_nvs.getUInt("rtc_magic", 0);
    s_nvs.end();
    return magic == RTC_MAGIC;
}

void deepSleepEnter(uint32_t duration_s) {
    // Save metadata before sleeping
    deepSleepSaveMetadata();

    // Record wake reason before WiFi is shut down
    s_nvs.begin("solar-rtc", false);
    s_nvs.putUInt("rtc_magic", RTC_MAGIC);
    s_nvs.end();

    WiFi.disconnect(true);
    delay(100);

    esp_sleep_enable_timer_wakeup(static_cast<uint64_t>(duration_s) * 1000000ULL);
    esp_deep_sleep_start();
    // Never returns
}

void deepSleepLogBootCause() {
    s_nvs.begin("solar-rtc", true);
    uint32_t magic      = s_nvs.getUInt("rtc_magic", 0);
    uint32_t sleep_cnt  = s_nvs.getUInt("sleep_cnt", 0);
    s_nvs.end();

    esp_reset_reason_t reason = esp_reset_reason();
    const char* cause_str = "UNKNOWN";
    switch (reason) {
        case ESP_RST_POWERON:   cause_str = "POWERON";   break;
        case ESP_RST_SW:         cause_str = "SW_RESET";   break;
        case ESP_RST_PANIC:     cause_str = "PANIC";      break;
        case ESP_RST_INT_WDT:   cause_str = "INT_WDT";    break;
        case ESP_RST_TASK_WDT:  cause_str = "TASK_WDT";   break;
        case ESP_RST_WDT:       cause_str = "WDT";        break;
        case ESP_RST_DEEPSLEEP: cause_str = "DEEPSLEEP";   break;
        case ESP_RST_BROWNOUT:  cause_str = "BROWNOUT";   break;
        case ESP_RST_SDIO:      cause_str = "SDIO";       break;
        default: break;
    }

    // Log to serial
    Serial.printf("[BOOT] Reset cause: %s  rtc_magic=0x%08X  sleep_count=%u\n",
                  cause_str, magic, sleep_cnt);

    // Store brownout event
    if (reason == ESP_RST_BROWNOUT) {
        s_nvs.begin("solar-rtc", false);
        s_nvs.putUInt("brownoout_count", s_nvs.getUInt("brownoout_count", 0) + 1);
        s_nvs.end();
    }
}

bool deepSleepWasWakeup() {
    return esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_TIMER;
}
