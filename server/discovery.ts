import dgram from 'node:dgram';
import os from 'node:os';

export const DISCOVERY_UDP_PORT = 41337;

export interface DiscoveredBridge {
  ip: string;
  protocol: string;
  baud: number;
  transport: string;
  online: boolean;
  hostname?: string;
  lastSeenAt: string;
  lastSeenMs: number;
}

/**
 * Picks the best non-loopback IPv4 LAN address for advertising this server to ESP32 bridges.
 * Prefers RFC1918 private LAN subnets (192.168.x.x, 10.x.x.x, 172.16-31.x.x) over Docker/Tailscale.
 */
export function detectLanIpv4(): string {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    const lower = name.toLowerCase();
    for (const a of addrs) {
      if (a.family !== 'IPv4' || a.internal) continue;
      let score = 10;
      if (a.address.startsWith('192.168.')) score += 50;
      else if (a.address.startsWith('10.')) score += 40;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(a.address)) score += 30;
      if (lower.startsWith('wl') || lower.startsWith('en') || lower.startsWith('eth')) score += 20;
      if (
        lower.includes('docker') ||
        lower.startsWith('br-') ||
        lower.startsWith('veth') ||
        lower.includes('tailscale') ||
        lower.startsWith('wwan') ||
        lower.startsWith('tun') ||
        lower.startsWith('utun') ||
        lower.startsWith('wg') ||
        lower.startsWith('ham') ||
        lower.startsWith('zt') ||
        a.address.startsWith('100.')
      ) {
        score -= 40;
      }
      candidates.push({ ip: a.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip || '127.0.0.1';
}

export class LanDiscoveryService {
  private socket: dgram.Socket | null = null;
  private bridges = new Map<string, DiscoveredBridge>();
  private running = false;

  constructor(private readonly httpPort: number, private readonly bindHost: string = '0.0.0.0') {}

  getServerUrl(): string {
    const ip = process.env.ADVERTISE_HOST?.trim() || detectLanIpv4();
    return `http://${ip}:${this.httpPort}`;
  }

  getDiscoveredBridges(): DiscoveredBridge[] {
    const cutoff = Date.now() - 90_000;
    const active: DiscoveredBridge[] = [];
    for (const [key, b] of this.bridges.entries()) {
      if (b.lastSeenMs < cutoff) {
        this.bridges.delete(key);
      } else {
        active.push(b);
      }
    }
    return active.sort((a, b) => b.lastSeenMs - a.lastSeenMs);
  }

  start() {
    if (this.running) return;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.socket = sock;

      sock.on('error', (err) => {
        console.warn(`[discovery] UDP port ${DISCOVERY_UDP_PORT} unavailable (continuing without UDP auto-discovery):`, err.message);
        try { sock.close(); } catch {}
        this.socket = null;
        this.running = false;
      });

      sock.on('message', (msg, rinfo) => {
        const text = msg.toString('utf8').trim();
        if (!text) return;

        // 1. ESP32 asking "where is the Sunny Side Up server?"
        if (text === 'SSU_DISCOVER' || text.includes('"discover"')) {
          const reply = JSON.stringify({
            ssu: 'server',
            url: this.getServerUrl(),
            port: this.httpPort,
            hostname: os.hostname(),
          });
          sock.send(Buffer.from(reply), rinfo.port, rinfo.address, () => {});
          return;
        }

        // 2. ESP32 announcing its presence on the LAN
        if (text.startsWith('{') && text.includes('"esp32"')) {
          try {
            const parsed = JSON.parse(text);
            if (parsed?.ssu === 'esp32') {
              const ip = typeof parsed.ip === 'string' && parsed.ip.trim() ? parsed.ip.trim() : rinfo.address;
              const now = Date.now();
              this.bridges.set(ip, {
                ip,
                protocol: typeof parsed.protocol === 'string' ? parsed.protocol : 'powmr_srne',
                baud: Number(parsed.baud) || 9600,
                transport: typeof parsed.transport === 'string' ? parsed.transport : 'USB-OTG',
                online: Boolean(parsed.online),
                hostname: typeof parsed.hostname === 'string' ? parsed.hostname : undefined,
                lastSeenAt: new Date(now).toISOString(),
                lastSeenMs: now,
              });
            }
          } catch {}
        }
      });

      sock.bind(DISCOVERY_UDP_PORT, '0.0.0.0', () => {
        this.running = true;
        try { sock.setBroadcast(true); } catch {}
        console.log(`[discovery] UDP auto-discovery listening on 0.0.0.0:${DISCOVERY_UDP_PORT} (advertising ${this.getServerUrl()})`);
        if (['127.0.0.1', 'localhost', '::1'].includes(this.bindHost)) {
          console.warn(`[discovery] WARNING: HTTP server is bound to ${this.bindHost} (loopback only). ESP32 bridges can find this PC but their POSTs to ${this.getServerUrl()} will be refused. Set HOST=0.0.0.0 in .env.local (and ideally API_TOKEN) and restart.`);
        }
      });
    } catch (err: any) {
      console.warn('[discovery] Failed to start UDP listener:', err?.message || err);
    }
  }

  stop() {
    this.running = false;
    if (this.socket) {
      try { this.socket.close(); } catch {}
      this.socket = null;
    }
  }
}
