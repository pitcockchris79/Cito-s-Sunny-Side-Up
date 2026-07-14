/**
 * =============================================================================
 *  Sunny Side Up — HTTP POST client (JSON + CBOR with fallback)
 * =============================================================================
 */
#ifndef SSU_HTTP_CLIENT_H
#define SSU_HTTP_CLIENT_H

#include <stdint.h>
#include <cstddef>

enum class HttpResult {
    OK,
    UNREACHABLE,
    TIMEOUT,
    SERVER_ERROR,
    CONTENT_TYPE_UNSUPPORTED,
    UNKNOWN
};

/**
 * POST raw JSON bytes to the configured backend.
 *
 * @param path    URL path (e.g. "/api/telemetry")
 * @param body    JSON or CBOR payload
 * @param len     Payload length in bytes
 * @param content_type  "application/json" or "application/cbor"
 * @param result  Pointer to receive the HTTP result code
 * @return true on 2xx, false on any failure
 */
bool httpPost(const char* path,
              const uint8_t* body,
              size_t len,
              const char* content_type,
              int* http_result);

/**
 * POST a C-string JSON body (convenience wrapper).
 */
HttpResult httpPostJson(const char* path, const char* json_body, int* http_result);

#endif // SSU_HTTP_CLIENT_H
