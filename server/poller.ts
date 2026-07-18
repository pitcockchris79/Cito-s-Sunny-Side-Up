import { setTimeout as wait } from 'node:timers/promises';
import type { LogEntry, Storage } from './storage.js';
import { efficiency as calcEff, lossWatts as calcLoss } from '../src/lib/metrics.js';

/**
 * Periodic inverter poller. Plugs into a Storage adapter and an InverterSource
 * so the server can ingest telemetry from an ESP32 (or any HTTP-speaking
 * device) without the frontend needing polling code of its own.
 *
 * Sources:
 *   - 'dummy'  → deterministic-ish random walk based on time-of-day (no hardware)
 *   - 'http'   → periodic GET of POLLER_URL, expects partial LogEntry JSON
 *
 * Modbus / RS485 is documented in HARDWARE_INTEGRATION_GUIDE.md but intentionally
 * not implemented here — the right place for it is the ESP32 firmware exposing
 * an HTTP bridge, not a server-side polling client across a USB-RS485 adapter.
 */

export type InverterSource = {
  name: string;
  fetchReading(): Promise<Omit<LogEntry, 'id'>>;
};

export interface PollerConfig {
  enabled: boolean;
  source: 'dummy' | 'http';
  intervalMs: number;
  url?: string;
  systemMode: 'grid-tied' | 'hybrid' | 'off-grid';
}

export function pollerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): PollerConfig {
  const sourceRaw = (env.POLLER_SOURCE || 'dummy').toLowerCase();
  const source: PollerConfig['source'] = sourceRaw === 'http' ? 'http' : 'dummy';
  const intervalMs = Math.max(1000, parseInt(env.POLLER_INTERVAL_MS || '10000', 10));
  const modeRaw = (env.POLLER_SYSTEM_MODE || 'hybrid').toLowerCase();
  const systemMode: PollerConfig['systemMode'] =
    modeRaw === 'grid-tied' ? 'grid-tied' :
    modeRaw === 'off-grid' ? 'off-grid' :
    'hybrid';
  return {
    enabled: ['1', 'true', 'yes', 'on'].includes((env.POLLER_ENABLED || '').toLowerCase()),
    source,
    intervalMs,
    url: env.POLLER_URL,
    systemMode,
  };
}

/* -------------------------------------------------------------------------- */
/*  Dummy source — same physics as the seed generator                          */
/* -------------------------------------------------------------------------- */

type WeatherKind = 'sunny' | 'cloudy' | 'overcast' | 'rainy' | 'shaded' | 'unknown';

const WEATHER_ATTEN: Record<WeatherKind, number> = {
  sunny:    1.0,
  cloudy:   0.4,
  overcast: 0.15,
  rainy:    0.08,
  shaded:   0.3,
  unknown:  0.7,
};

function pickWeather(seed: number, hour: number): WeatherKind {
  // Vary weather across the day and across days; deterministic on input.
  const r = Math.abs(Math.sin(seed * 17 + hour * 0.91));
  if (r > 0.7) return 'sunny';
  if (r > 0.45) return 'cloudy';
  if (r > 0.25) return 'overcast';
  if (r > 0.12) return 'rainy';
  return 'sunny';
}

export class DummyInverterSource implements InverterSource {
  readonly name = 'dummy';
  private daySeed = Math.floor(Date.now() / 86400000);

  constructor(private systemMode: 'grid-tied' | 'hybrid' | 'off-grid' = 'hybrid') {}

  async fetchReading(): Promise<Omit<LogEntry, 'id'>> {
    const now = new Date();
    const hour = now.getHours();
    const weather = pickWeather(this.daySeed, hour);
    const atten = WEATHER_ATTEN[weather];

    // Solar bell curve peaking at 13:00
    const hourOffset = hour - 13;
    const solarFactor = Math.max(0, Math.exp(-Math.pow(hourOffset, 2) / 14));
    if (solarFactor === 0) {
      // Night: emit a low-amp stub so the timeline stays unbroken
      return {
        timestamp: now.toISOString(),
        solarVolts: 0,
        solarAmps: 0,
        solarWatts: 0,
        inverterVolts: 240,
        inverterAmps: 0.1,
        inverterWatts: 0,
        efficiency: 0,
        lossWatts: 0,
        systemMode: this.systemMode,
        weather,
        notes: 'No solar production (night). Inverter idle.',
      };
    }

    const baseVolts = 320;
    const voltageFluc = (Math.sin(hour / 2) * 15) + (Math.random() * 5);
    const solarVolts = Math.round(baseVolts + voltageFluc);

    const maxAmps = 10.5;
    const baseAmps = maxAmps * solarFactor * atten;
    const ampsFluc = (Math.random() * 0.4) - 0.2;
    const solarAmps = Math.max(0.1, Math.round((baseAmps + ampsFluc) * 100) / 100);

    const solarWatts = Math.round(solarVolts * solarAmps);

    // Generate realistic noise as a watts-equivalent (drives thermal loss);
    // derived fields are then derived from raw watts via the same pure
    // functions the frontend uses, so demo data is bit-for-bit consistent.
    const baseEff = 96.2;
    const tempFactor = hour >= 11 && hour <= 15 ? 1.5 : 0.5;
    const effVariation = baseEff - tempFactor - (Math.random() * 0.8);
    const inverterWatts = Math.max(0, Math.round(solarWatts * (effVariation / 100)));

    const inverterVolts = Math.round(240 + (Math.sin(hour / 4) * 3) + (Math.random() * 1.5));
    const inverterAmps = inverterWatts > 0
      ? Math.max(0.1, Math.round((inverterWatts / inverterVolts) * 100) / 100)
      : 0.1;

    const ambientTemp = 18 + Math.sin((hour - 8) / 3) * 8;
    const panelTemp = Math.round(ambientTemp + (solarFactor * 25 * atten));
    const gridFreq = Number((59.95 + (Math.random() * 0.1)).toFixed(2));

    return {
      timestamp: now.toISOString(),
      solarVolts,
      solarAmps,
      solarWatts,
      inverterVolts,
      inverterAmps,
      inverterWatts,
      efficiency: calcEff({ solarWatts, inverterWatts }),
      lossWatts: calcLoss({ solarWatts, inverterWatts }),
      panelTemp,
      gridFreq,
      systemMode: this.systemMode,
      weather,
      notes: undefined,
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  HTTP source — polls a JSON endpoint exposed by an ESP32                    */
/* -------------------------------------------------------------------------- */

export class HttpInverterSource implements InverterSource {
  readonly name = 'http';
  // Retry policy for transient upstream failures (ESP32 rebooting, WiFi
  // flapping, momentary 5xx). Three attempts at 250/500/1000 ms is enough
  // to ride out a WiFi reconnect without backing off so far that the
  // dashboard sees a multi-second gap for a single dropped request.
  private readonly maxAttempts = 3;
  private readonly baseBackoffMs = 250;

  constructor(private url: string) {}

  async fetchReading(): Promise<Omit<LogEntry, 'id'>> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const res = await fetch(this.url, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) {
          // 4xx is client error (firmware sent bad shape); don't retry.
          // 5xx is upstream problem; worth a retry.
          if (res.status >= 400 && res.status < 500) {
            throw new Error(`HttpInverterSource: ${this.url} → ${res.status} ${res.statusText} (not retrying)`);
          }
          throw new Error(`HttpInverterSource: ${this.url} → ${res.status} ${res.statusText}`);
        }
        const data: any = await res.json();
        return normalizeHttpReading(data);
      } catch (e) {
        lastErr = e;
        if (attempt < this.maxAttempts) {
          await wait(this.baseBackoffMs * attempt);
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

export function normalizeHttpReading(data: any): Omit<LogEntry, 'id'> {
  const solarWatts = numField(data.solarWatts, data.dcW);
  const solarVolts = numField(data.solarVolts, data.dcV, data.voltage);
  const solarAmps = numField(data.solarAmps, data.dcA, data.current);
  const inverterWatts = numField(data.inverterWatts, data.acW, data.outputW);
  const inverterVolts = numField(data.inverterVolts, data.acV);
  const inverterAmps = numField(data.inverterAmps, data.acA);
  // Use the same pure functions as the frontend — single source of truth,
  // no clamp drift between server- and client-derived values. Explicity-set
  // upstream efficiency is ignored on purpose: trusting raw watts keeps the
  // graph math self-consistent.
  const efficiency = solarWatts > 0
    ? calcEff({ solarWatts, inverterWatts })
    : 0;
  const lossWatts = calcLoss({ solarWatts, inverterWatts });

  return {
    timestamp: typeof data.timestamp === 'string' ? data.timestamp : new Date().toISOString(),
    solarVolts,
    solarAmps,
    solarWatts,
    inverterVolts,
    inverterAmps,
    inverterWatts,
    efficiency,
    lossWatts,
    panelTemp: numFieldOpt(data.panelTemp),
    gridFreq: numFieldOpt(data.gridFreq),
    batterySoC: numFieldOpt(data.batterySoC),
    systemMode: data.systemMode,
    weather: data.weather,
    notes: data.notes,
    userId: data.userId,
  };
}

function numField(...candidates: any[]): number {
  for (const c of candidates) {
    const n = typeof c === 'number' ? c : (typeof c === 'string' ? Number(c) : NaN);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function numFieldOpt(c: any): number | undefined {
  if (c == null || c === '') return undefined;
  const n = typeof c === 'number' ? c : Number(c);
  return Number.isFinite(n) ? n : undefined;
}

/* -------------------------------------------------------------------------- */
/*  Poller loop                                                                */
/* -------------------------------------------------------------------------- */

export function buildSource(cfg: PollerConfig): InverterSource {
  if (cfg.source === 'http') {
    if (!cfg.url) {
      throw new Error('POLLER_SOURCE=http requires POLLER_URL to be set');
    }
    return new HttpInverterSource(cfg.url);
  }
  return new DummyInverterSource(cfg.systemMode);
}

export class InverterPoller {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastError: string | null = null;
  private tickCount = 0;
  private lastReadingAt: string | null = null;

  constructor(
    private source: InverterSource,
    private storage: Storage,
    private intervalMs: number,
  ) {}

  async tickOnce(): Promise<{ ok: boolean; error?: string; reading?: Omit<LogEntry, 'id'> }> {
    try {
      const reading = await this.source.fetchReading();
      const id = `poller-${Date.now()}-${Math.floor(Math.random() * 1e6).toString(36)}`;
      const full: LogEntry = { id, ...reading };
      if (this.storage.mode === 'local') {
        this.storage.upsertLogs([full]);
      }
      this.lastReadingAt = new Date().toISOString();
      this.tickCount += 1;
      this.lastError = null;
      return { ok: true, reading };
    } catch (e: any) {
      this.lastError = e?.message || String(e);
      return { ok: false, error: this.lastError };
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      while (this.running) {
        await this.tickOnce();
        await wait(this.intervalMs);
      }
    };
    loop().catch((e) => {
      console.error('[poller] fatal:', e);
    });
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  status() {
    return {
      running: this.running,
      source: this.source.name,
      intervalMs: this.intervalMs,
      lastReadingAt: this.lastReadingAt,
      lastError: this.lastError,
      tickCount: this.tickCount,
    };
  }
}
