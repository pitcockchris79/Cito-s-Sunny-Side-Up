/**
 * =============================================================================
 *  Sunny Side Up — mDNS service discovery
 * =============================================================================
 */
#ifndef SSU_MDNS_DISCOVERY_H
#define SSU_MDNS_DISCOVERY_H

#include <stdint.h>
#include <cstddef>

/**
 * Announce the HTTP service via mDNS.
 * Called automatically by WifiManager when STA connection is established.
 */
void mdnsAnnounce();

/**
 * Look up the backend service on the local network.
 * Returns true and fills `out_ip` if found; otherwise returns false.
 *
 * Uses synchronous query — call sparingly (once at startup is sufficient).
 */
bool mdnsDiscoverBackend(const char* service,
                         char*       out_ip,
                         size_t      ip_buflen,
                         uint16_t*   out_port);

#endif // SSU_MDNS_DISCOVERY_H
