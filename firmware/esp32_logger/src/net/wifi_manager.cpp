/**
 *  WiFi manager — STA + AP fallback with captive portal.
 */
#include "net/wifi_manager.h"
#include "net/backoff.h"
#include "secrets.h"
#include "config.h"
#include <WiFi.h>
#include <ESPmDNS.h>
#include <esp_wifi.h>

extern "C" {

static BackoffHelper reconnect_backoff(1000, 60000);  // 1 s → 60 s cap
static uint32_t      _connect_start_ms = 0;
static bool          _ap_started = false;

WifiManager::WifiManager() {}

void WifiManager::begin() {
    // Pre-connect in station mode
    _state = WifiState::CONNECTING;
    _connect_start_ms = millis();
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void WifiManager::apSSIDFromChipID(char* buf, size_t buflen) {
    uint8_t mac[6];
    esp_efuse_mac_get_default(mac);
    snprintf(buf, buflen, "%s%02X%02X%02X",
             SSU_AP_SSID_PREFIX, mac[3], mac[4], mac[5]);
}

static void startAccessPoint() {
    char ap_ssid[32];
    WifiManager::apSSIDFromChipID(ap_ssid, sizeof(ap_ssid));

    WiFi.mode(WIFI_AP);
    // AP + STA can't coexist easily on ESP32; start AP-only
    bool ok = WiFi.softAP(ap_ssid, SSU_AP_PASSWORD);
    if (ok) {
        _ap_started = true;
    }
    (void)ok;
}

static void startCaptivePortal() {
    // In a full implementation, DNSServer would bind to *.local.
    // Here we flag that we are in AP mode — the backend URL can be
    // reconfigured via a serial command or the captive portal page.
    startAccessPoint();
}

WifiState WifiManager::loop() {
    switch (_state) {
        case WifiState::CONNECTING: {
            wl_status_t s = WiFi.status();
            if (s == WL_CONNECTED) {
                _state = WifiState::CONNECTED;
                reconnect_backoff.reset();
                // Announce mDNS
                if (!MDNS.begin(MDNS_HOSTNAME)) {
                    // log but don't halt
                }
                MDNS.addService("http", "tcp", 80);
                break;
            }
            if (s == WL_CONNECT_FAILED || s == WL_NO_SSID_AVAIL ||
                s == WL_IDLE_STATUS || s == WL_DISCONNECTED) {
                if (reconnect_backoff.shouldRetry()) {
                    // Next attempt will happen after backoff delay
                } else {
                    // Give up STA — go to AP
                    startCaptivePortal();
                    _state = WifiState::AP_MODE;
                }
                break;
            }
            // still connecting (WL_NO_SSID_AVAIL is not yet a failure)
            break;
        }

        case WifiState::CONNECTED: {
            if (WiFi.status() != WL_CONNECTED) {
                _state = WifiState::CONNECTING;
                reconnect_backoff.reset();
            }
            break;
        }

        case WifiState::AP_MODE:
            // Stay in AP; allow reconfiguration via serial
            break;

        default:
            break;
    }
    return _state;
}

bool WifiManager::isConnected() const {
    return _state == WifiState::CONNECTED;
}

bool WifiManager::isAPMode() const {
    return _state == WifiState::AP_MODE;
}

const char* WifiManager::localIP() const {
    static char ip_str[16];
    if (_state == WifiState::CONNECTED) {
        IPAddress ip = WiFi.localIP();
        snprintf(ip_str, sizeof(ip_str), "%d.%d.%d.%d",
                 ip[0], ip[1], ip[2], ip[3]);
    } else if (_state == WifiState::AP_MODE) {
        IPAddress ip = WiFi.softAPIP();
        snprintf(ip_str, sizeof(ip_str), "%d.%d.%d.%d",
                 ip[0], ip[1], ip[2], ip[3]);
    } else {
        return "0.0.0.0";
    }
    return ip_str;
}

const char* WifiManager::macAddress() const {
    static char mac_str[18];
    uint8_t mac[6];
    esp_efuse_mac_get_default(mac);
    snprintf(mac_str, sizeof(mac_str), "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    return mac_str;
}

} // extern "C"
