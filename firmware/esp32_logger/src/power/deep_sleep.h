/**
 * =============================================================================
 *  Sunny Side Up — Deep-sleep manager
 * =============================================================================
 *
 *  Uses RTC slow memory to persist WiFi credentials and backend URL across
 *  deep-sleep cycles, avoiding a full re-connect on wake.
 *
 *  RTC slow memory layout (64 bytes reserved in struct rtc_metadata):
 *    [0..31]   WiFi SSID (null-terminated ASCII)
 *    [32..63]  WiFi password (null-terminated ASCII)
 *    [64..95]  Backend host (null-terminated ASCII)
 *    [96..127] INGEST_TOKEN (null-terminated ASCII)
 *    [128..131] last_energy_accumulator (float) — NOT persisted via slow mem
 *              (use Preferences/NVS for persistent counters)
 */
#ifndef SSU_DEEP_SLEEP_H
#define SSU_DEEP_SLEEP_H

#include <stdint.h>

/**
 * Persist key metadata into RTC slow memory before sleeping.
 */
void deepSleepSaveMetadata();

/**
 * Load metadata from RTC slow memory after waking.
 * Returns true if valid magic was found (previously slept with data saved).
 */
bool deepSleepLoadMetadata();

/**
 * Enter deep-sleep for `duration_s` seconds.
 * WiFi is disconnected first; RTC slow memory retains credentials.
 *
 * @param duration_s  Sleep duration in seconds.
 */
void deepSleepEnter(uint32_t duration_s);

/**
 * Log the brown-out reset cause to serial + Preferences/NVS.
 */
void deepSleepLogBootCause();

/**
 * Returns true when this wake was from deep-sleep (not a cold boot).
 */
bool deepSleepWasWakeup();

#endif // SSU_DEEP_SLEEP_H
