/*
 * =============================================================================
 *  Sunny Side Up — ESP32 Logger secrets
 * -----------------------------------------------------------------------------
 *  PLACEHOLDER VALUES — do not flash this file as-is.
 *  Real values must be filled in by the operator. The file is .gitignore'd.
 *
 *      cp secrets.h.template secrets.h
 *      $EDITOR secrets.h
 * =============================================================================
 */
#ifndef SSU_SECRETS_H
#define SSU_SECRETS_H

// Placeholder values — compilation succeeds; runtime will fail to connect.
#define WIFI_SSID            "PLACEHOLDER_WIFI_SSID"
#define WIFI_PASSWORD        "PLACEHOLDER_WIFI_PASSWORD"
#define BACKEND_HOST         "127.0.0.1:3000"
#define INGEST_TOKEN         "PLACEHOLDER_INGEST_TOKEN_CHANGE_ME"
#define INVERTER_ID          "esp32-01"

#endif // SSU_SECRETS_H