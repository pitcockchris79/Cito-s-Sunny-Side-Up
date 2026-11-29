import type { InverterModelProfile, ProtocolId } from '../../src/lib/inverters.js';
import type { InverterDriver, NormalizedTelemetry } from './types.js';
import { powmrSrneDriver } from './powmrSrne.js';
import { voltronicQpigsDriver } from './voltronicQpigs.js';
import { victronVeDirectDriver } from './victronVeDirect.js';

export * from './types.js';
export * from './powmrSrne.js';
export * from './voltronicQpigs.js';
export * from './victronVeDirect.js';

const DRIVERS: Partial<Record<ProtocolId, InverterDriver>> = {
  powmr_srne: powmrSrneDriver,
  voltronic_qpigs: voltronicQpigsDriver,
  victron_vedirect: victronVeDirectDriver,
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
