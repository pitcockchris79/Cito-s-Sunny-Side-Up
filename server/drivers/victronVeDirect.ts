import type { InverterModelProfile } from '../../src/lib/inverters.js';
import type { InverterDriver, NormalizedTelemetry } from './types.js';

const VICTRON_CS_MODE: Record<number, string> = {
  0: 'Off',
  2: 'Fault',
  3: 'Bulk',
  4: 'Absorption',
  5: 'Float',
  7: 'Equalize',
  9: 'Inverting',
  245: 'Starting',
  247: 'Auto Equalize',
  252: 'External Control',
};

/**
 * Verifies the modulo-256 checksum of a Victron VE.Direct text block if a
 * `Checksum\t<byte>` line is present.
 */
export function verifyVeDirectChecksum(raw: string | Uint8Array): boolean {
  const bytes = typeof raw === 'string' ? Buffer.from(raw, 'latin1') : raw;
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    sum = (sum + bytes[i]) & 0xff;
  }
  return sum === 0;
}

/**
 * Parses a Victron VE.Direct ASCII key-value block:
 *   V\t26850       (mV — battery voltage)
 *   I\t12400       (mA — battery current, positive = charging in MPPT)
 *   VPV\t68400     (mV — PV voltage)
 *   PPV\t340       (W  — PV power)
 *   CS\t3          (Charge state)
 *   ERR\t0         (Error code)
 *   H19\t1250      (0.01 kWh — yield total)
 *   H20\t120       (0.01 kWh — yield today)
 *   SOC\t845       (0.1 % — BMV/SmartShunt state of charge)
 */
export const victronVeDirectDriver: InverterDriver = {
  protocolId: 'victron_vedirect',
  name: 'Victron VE.Direct (Text Protocol)',

  parseFrame(frame: string | Uint8Array, _profile?: InverterModelProfile): NormalizedTelemetry | null {
    const raw = typeof frame === 'string' ? frame : Buffer.from(frame).toString('latin1');
    const lines = raw.split(/\r?\n/);
    const kv: Record<string, string> = {};
    let hasChecksum = false;

    for (const line of lines) {
      if (!line.includes('\t')) continue;
      const tabIdx = line.indexOf('\t');
      const key = line.slice(0, tabIdx).trim();
      const val = line.slice(tabIdx + 1).trim();
      if (key === 'Checksum') {
        hasChecksum = true;
      } else if (key) {
        kv[key] = val;
      }
    }

    if (Object.keys(kv).length === 0) return null;
    if (hasChecksum && !verifyVeDirectChecksum(frame)) return null;

    // Must have at least battery voltage or PV voltage/power to be a valid telemetry block
    if (kv.V === undefined && kv.VPV === undefined && kv.PPV === undefined) return null;

    const batteryVolts = kv.V !== undefined ? Number((Number(kv.V) / 1000).toFixed(2)) : 0;
    // Victron MPPT reports positive I for charging; invert to Sunny Side Up convention (negative = charging)
    const victronCurrentA = kv.I !== undefined ? Number((Number(kv.I) / 1000).toFixed(2)) : 0;
    const batteryAmps = Number((-victronCurrentA).toFixed(2));
    const solarVolts = kv.VPV !== undefined ? Number((Number(kv.VPV) / 1000).toFixed(2)) : 0;
    const solarWatts = kv.PPV !== undefined ? Math.round(Number(kv.PPV)) : 0;
    const solarAmps = solarVolts > 5 ? Number((solarWatts / solarVolts).toFixed(2)) : 0;

    const batterySoC = kv.SOC !== undefined
      ? Math.round(Math.max(0, Math.min(100, Number(kv.SOC) / 10)))
      : undefined;

    const csCode = kv.CS !== undefined ? Number(kv.CS) : -1;
    const mode = VICTRON_CS_MODE[csCode] || 'Active';
    const errCode = kv.ERR !== undefined ? Number(kv.ERR) : 0;
    const yieldTodayKwh = kv.H20 !== undefined ? Number((Number(kv.H20) * 0.01).toFixed(2)) : undefined;
    const yieldTotalKwh = kv.H19 !== undefined ? Number((Number(kv.H19) * 0.01).toFixed(2)) : undefined;

    return {
      timestamp: new Date().toISOString(),
      solarVolts,
      solarAmps,
      solarWatts,
      inverterVolts: 0,
      inverterAmps: 0,
      inverterWatts: 0,
      efficiency: 0,
      lossWatts: 0,
      batterySoC,
      batteryVolts,
      batteryAmps,
      systemMode: 'off-grid',
      weather: 'unknown',
      extra: {
        protocol: 'victron_vedirect',
        mode,
        faultCode: errCode,
        ...(yieldTodayKwh !== undefined ? { pvTodayKwh: yieldTodayKwh } : {}),
        ...(yieldTotalKwh !== undefined ? { pvTotalKwh: yieldTotalKwh } : {}),
      },
    };
  },
};
