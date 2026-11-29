import type { InverterModelProfile, ProtocolId } from '../../src/lib/inverters.js';
import type { InverterDriver, NormalizedTelemetry } from './types.js';
import { powmrSrneDriver } from './powmrSrne.js';
import { voltronicQpigsDriver } from './voltronicQpigs.js';
import { victronVeDirectDriver } from './victronVeDirect.js';
import { luxpowerEg4Driver } from './luxpowerEg4.js';
import { deyeSolarkDriver } from './deyeSolark.js';
import { growattModbusDriver } from './growattModbus.js';

export * from './types.js';
export * from './powmrSrne.js';
export * from './voltronicQpigs.js';
export * from './victronVeDirect.js';
export * from './luxpowerEg4.js';
export * from './deyeSolark.js';
export * from './growattModbus.js';
export * from './debugCompare.js';

const genericHttpDriver: InverterDriver = {
  protocolId: 'generic_http',
  name: 'Generic / Custom JSON Push',
  parseFrame(frame: string | Uint8Array): NormalizedTelemetry | null {
    try {
      const text = typeof frame === 'string' ? frame : Buffer.from(frame).toString('utf8');
      const d = JSON.parse(text);
      if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
      if (d.b0 || d.input0 || d.deyeRegs || d.growatt0) return null;
      if (d.batteryVolts === undefined && d.solarWatts === undefined && d.inverterWatts === undefined) return null;
      const n = (v: any, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
      return {
        timestamp: typeof d.timestamp === 'string' ? d.timestamp : new Date().toISOString(),
        solarVolts: n(d.solarVolts),
        solarAmps: n(d.solarAmps),
        solarWatts: n(d.solarWatts),
        inverterVolts: n(d.inverterVolts),
        inverterAmps: n(d.inverterAmps),
        inverterWatts: n(d.inverterWatts),
        efficiency: n(d.efficiency),
        lossWatts: n(d.lossWatts),
        panelTemp: typeof d.panelTemp === 'number' ? d.panelTemp : undefined,
        gridFreq: typeof d.gridFreq === 'number' ? d.gridFreq : undefined,
        batterySoC: typeof d.batterySoC === 'number' ? d.batterySoC : undefined,
        batteryVolts: typeof d.batteryVolts === 'number' ? d.batteryVolts : undefined,
        batteryAmps: typeof d.batteryAmps === 'number' ? d.batteryAmps : undefined,
        systemMode: d.systemMode || 'hybrid',
        weather: d.weather || 'unknown',
        extra: { protocol: 'generic_http', ...(d.extra || {}) },
      };
    } catch {
      return null;
    }
  },
};

const DRIVERS: Partial<Record<ProtocolId, InverterDriver>> = {
  powmr_srne: powmrSrneDriver,
  voltronic_qpigs: voltronicQpigsDriver,
  victron_vedirect: victronVeDirectDriver,
  luxpower_eg4: luxpowerEg4Driver,
  deye_solark: deyeSolarkDriver,
  growatt_modbus: growattModbusDriver,
  generic_http: genericHttpDriver,
};

export function getDriver(protocolId: ProtocolId): InverterDriver | undefined {
  return DRIVERS[protocolId];
}

export function listImplementedDrivers(): ProtocolId[] {
  return Object.keys(DRIVERS) as ProtocolId[];
}

/**
 * Inspects a raw frame and detects the matching inverter protocol automatically.
 */
export function autoDetectProtocol(frame: string | Uint8Array): ProtocolId | null {
  const raw = typeof frame === 'string' ? frame : Buffer.from(frame).toString('latin1');
  const trimmed = raw.trim();

  // Voltronic PI30 QPIGS response starts with '(' followed by space-separated floats
  if (trimmed.startsWith('(') && /^\(\d{2,3}\.\d\s+\d{2}\.\d\s+/.test(trimmed)) {
    return 'voltronic_qpigs';
  }

  // Victron VE.Direct text block contains tab-delimited V\t, VPV\t, or PPV\t lines
  if (/^(V|VPV|PPV|CS|PID)\t/m.test(raw)) {
    return 'victron_vedirect';
  }

  // PowMr/SRNE JSON register blocks
  if (trimmed.startsWith('{') && trimmed.includes('"b0"') && trimmed.includes('"b1"')) {
    return 'powmr_srne';
  }

  // EG4 / LuxPower input register block
  if (trimmed.startsWith('{') && trimmed.includes('"input0"')) {
    return 'luxpower_eg4';
  }

  // Deye / Sol-Ark holding register map
  if (trimmed.startsWith('{') && trimmed.includes('"deyeRegs"')) {
    return 'deye_solark';
  }

  // Growatt SPF input register block
  if (trimmed.startsWith('{') && trimmed.includes('"growatt0"')) {
    return 'growatt_modbus';
  }

  return null;
}

export function parseRawFrame(
  protocolId: ProtocolId | 'auto',
  frame: string | Uint8Array,
  profile?: InverterModelProfile
): { protocolId: ProtocolId; reading: NormalizedTelemetry } | null {
  const resolved = protocolId === 'auto' ? autoDetectProtocol(frame) : protocolId;
  if (!resolved) return null;
  const driver = DRIVERS[resolved];
  if (!driver) return null;
  const reading = driver.parseFrame(frame, profile);
  if (!reading) return null;
  return { protocolId: resolved, reading };
}
