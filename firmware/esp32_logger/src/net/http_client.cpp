/**
 *  HTTP POST client with bearer auth and CBOR→JSON fallback.
 */
#include "net/http_client.h"
#include "secrets.h"
#include "config.h"
#include <WiFi.h>
#include <HTTPClient.h>

bool httpPost(const char* path,
              const uint8_t* body,
              size_t len,
              const char* content_type,
              int* http_result) {
    if (WiFi.status() != WL_CONNECTED) {
        *http_result = 0;
        return false;
    }

    HTTPClient http;
    char url[256];
    snprintf(url, sizeof(url), "http://%s%s", BACKEND_HOST, path);

    if (!http.begin(url)) {
        *http_result = 0;
        return false;
    }

    http.setTimeout(HTTP_TIMEOUT_MS);
    http.setUserAgent("SunnyLogger/1.0 ESP32-S3");
    http.addHeader("Content-Type", content_type);
    http.addHeader("Authorization", "Bearer " INGEST_TOKEN);
    http.addHeader("Accept", "application/json");

    // Cast away const for HTTPClient::POST signature
    int code = http.POST(const_cast<uint8_t*>(body), len);
    *http_result = code;
    http.end();

    return (code >= 200 && code < 300);
}

HttpResult httpPostJson(const char* path, const char* json_body, int* http_result) {
    bool ok = httpPost(path,
                       reinterpret_cast<const uint8_t*>(json_body),
                       strlen(json_body),
                       "application/json",
                       http_result);
    if (ok) return HttpResult::OK;
    if (*http_result == 0) return HttpResult::UNREACHABLE;
    if (*http_result < 0) return HttpResult::TIMEOUT;
    if (*http_result >= 500) return HttpResult::SERVER_ERROR;
    return HttpResult::UNKNOWN;
}
