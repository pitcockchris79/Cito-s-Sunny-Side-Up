import type { LogEntry } from '../storage.js';
import type { InverterModelProfile, ProtocolId } from '../../src/lib/inverters.js';

export type NormalizedTelemetry = Omit<LogEntry, 'id'>;

export interface InverterDriver {
  readonly protocolId: ProtocolId;
  readonly name: string;
  /**
   * Parse a raw wire frame (ASCII string or byte buffer) into normalized LogEntry telemetry.
   * Returns null if the frame is malformed or checksum fails.
   */
  parseFrame(frame: string | Uint8Array, profile?: InverterModelProfile): NormalizedTelemetry | null;
}

/**
 * Shared physical inverter efficiency model when DC-to-AC conversion is active.
 * Suppresses low-load (< 18W) and standby/bypass noise.
 */
export function computePhysicalEfficiency(
  acWatts: number,
  ratedAcWatts: number,
  idleTareWatts: number,
  invertingActive: boolean
): { efficiency: number; lossWatts: number } {
  if (!invertingActive || acWatts < 18) {
    return { efficiency: 0, lossWatts: 0 };
  }
  const rated = Math.max(500, ratedAcWatts || 3000);
  const p0 = Math.max(5, idleTareWatts || 28);
  const ratio = acWatts / rated;
  const loss = p0 + 0.045 * acWatts + 0.035 * rated * ratio * ratio;
  const eff = Math.max(0, Math.min(94.5, (acWatts / (acWatts + loss)) * 100));
  return {
    efficiency: Number(eff.toFixed(1)),
    lossWatts: Math.round(loss),
  };
}
