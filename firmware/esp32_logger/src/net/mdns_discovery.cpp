/**
 *  mDNS service announcement and discovery.
 */
#include "net/mdns_discovery.h"
#include "secrets.h"
#include "config.h"
#include <ESPmDNS.h>
#include <WiFi.h>

void mdnsAnnounce() {
    // Announce HTTP service — the backend can discover us
    MDNS.addService("http", "tcp", 80);
    // TXT record with firmware version / mode
    MDNS.addServiceTxt("http", "tcp", "fw", "1.0.0");
    MDNS.addServiceTxt("http", "tcp", "mode", SSU_MODE_STR);
}

bool mdnsDiscoverBackend(const char* service,
                         char*       out_ip,
                         size_t      ip_buflen,
                         uint16_t*   out_port) {
    if (!MDNS.begin(MDNS_HOSTNAME)) return false;

    int n = MDNS.queryService(service, "tcp");
    if (n <= 0) return false;

    // Grab first result
    IPAddress ip = MDNS.IP(0);
    uint16_t  port = MDNS.port(0);

    snprintf(out_ip, ip_buflen, "%d.%d.%d.%d", ip[0], ip[1], ip[2], ip[3]);
    *out_port = port;
    return true;
}

