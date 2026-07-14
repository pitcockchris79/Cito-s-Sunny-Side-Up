/**
 * =============================================================================
 *  Sunny Side Up — WiFi manager (STA primary + AP fallback + captive portal)
 * =============================================================================
 */
#ifndef SSU_WIFI_MANAGER_H
#define SSU_WIFI_MANAGER_H

#include <stdint.h>
#include <cstddef>

enum class WifiState {
    IDLE,
    CONNECTING,
    CONNECTED,
    AP_MODE,
    FAILED
};

class WifiManager {
public:
    WifiManager();

    /**
     * Begin connection:
     *  1. Try STA with ssid/password from secrets.h.
     *  2. On failure after MAX_ATTEMPTS → start AP with captive portal.
     *  3. mDNS announcement fires once connected.
     */
    void begin();

    /** Call every loop iteration. Returns current state. */
    WifiState loop();

    bool       isConnected()   const;
    bool       isAPMode()      const;
    const char* localIP()      const;
    const char* macAddress()    const;

    /** Format AP SSID as Sunny-Setup-<chipid> */
    static void apSSIDFromChipID(char* buf, size_t buflen);

private:
    WifiState _state = WifiState::IDLE;
    bool      _sta_attempted = false;
};

#endif // SSU_WIFI_MANAGER_H
