import type { InverterModelProfile } from '../../src/lib/inverters.js';
import { computePhysicalEfficiency, type InverterDriver, type NormalizedTelemetry } from './types.js';

const GROWATT_STATUS: Record<number, string> = {
  0: 'Standby',
  1: 'No Use',
  2: 'Discharge',
  3: 'Fault',
  4: 'Flash',
  5: 'PV Charge',
  6: 'AC Charge',
  7: 'Combine Charge',
  8: 'Combine Charge & Bypass',
  9: 'PV Charge & Bypass',
  10: 'AC Charge & Bypass',
  11: 'Bypass',
  12: 'PV Charge & Discharge',
};

function u32(hi: number, lo: number): number {
  return ((hi & 0xffff) * 65536) + (lo & 0xffff);
}

export interface GrowattInputBlock {
  /** Growatt SPF input registers 0..38 (FC 0x04) */
  growatt0: number[];
}

/**
 * Decodes Growatt SPF 3000TL LVM / SPF 5000ES Input Registers (FC 0x04, 0..38).
 */
export function decodeGrowattBlocks(
  blocks: GrowattInputBlock,
  profile?: InverterModelProfile
): NormalizedTelemetry | null {
  const r = blocks.growatt0;
  if (!Array.isArray(r) || r.length < 28) return null;

  const statusCode = r[0];
  const pv1V = r[1] * 0.1;
  const pv2V = r[2] * 0.1;
  const pv1W = u32(r[3], r[4]) * 0.1;
  const pv2W = u32(r[5], r[6]) * 0.1;
  const solarWatts = Math.round(pv1W + pv2W);
  const activePvV = [pv1V, pv2V].filter((v) => v > 10);
  const solarVolts = activePvV.length > 0
    ? Number((activePvV.reduce((a, b) => a + b, 0) / activePvV.length).toFixed(1))
    : 0;
  const solarAmps = solarVolts > 5 ? Number((solarWatts / solarVolts).toFixed(2)) : 0;

  const inverterWatts = Math.round(u32(r[9], r[10]) * 0.1);
  const apparentVA = Math.round(u32(r[11], r[12]) * 0.1);
  const batteryVolts = Number((r[17] * 0.01).toFixed(2));
  const batterySoC = Math.max(0, Math.min(100, Math.round(r[18])));

  const mainsVolts = Number((r[20] * 0.1).toFixed(1));
  const mainsFreq = Number((r[21] * 0.01).toFixed(2));
  const inverterVolts = Number((r[22] * 0.1).toFixed(1));
  const gridFreq = Number((r[23] * 0.01).toFixed(2));
  const panelTemp = Number((r[25] * 0.1).toFixed(1));
  const loadPct = Number((r[27] * 0.1).toFixed(1));
  const inverterAmps = r.length > 34
    ? Number((r[34] * 0.1).toFixed(2))
    : (inverterVolts > 10 ? Number((apparentVA / inverterVolts).toFixed(2)) : 0);
  const mainsWatts = r.length > 37 ? Math.round(u32(r[36], r[37]) * 0.1) : 0;

  const mode = GROWATT_STATUS[statusCode] || 'Hybrid';
  const mainsBypass = statusCode === 8 || statusCode === 9 || statusCode === 10 || statusCode === 11;
  const invertingActive = !mainsBypass && inverterWatts >= 18;
  const { efficiency, lossWatts } = computePhysicalEfficiency(
    inverterWatts,
    profile?.ratedAcWatts ?? 3000,
    profile?.idleTareWatts ?? 35,
    invertingActive
  );

  // Derive net battery current from DC bus balance (negative = charging, positive = discharging)
  let batteryAmps = 0;
  if (batteryVolts > 10) {
    if (mainsBypass) {
      batteryAmps = solarWatts > 10 ? Number((-solarWatts / batteryVolts).toFixed(2)) : 0;
    } else {
      const deficitW = (inverterWatts + lossWatts) - solarWatts;
      batteryAmps = Number((deficitW / batteryVolts).toFixed(2));
    }
  }

  return {
    timestamp: new Date().toISOString(),
    solarVolts,
    solarAmps,
    solarWatts,
    inverterVolts,
    inverterAmps,
    inverterWatts,
    efficiency,
    lossWatts,
    panelTemp,
    gridFreq,
    batterySoC,
    batteryVolts,
    batteryAmps,
    systemMode: mainsVolts > 80 ? 'hybrid' : 'off-grid',
    weather: 'unknown',
    extra: {
      protocol: 'growatt_modbus',
      mode,
      statusCode,
      mainsBypass,
      mainsVolts,
      mainsFreq,
      mainsWatts,
      apparentVA,
      loadPct,
    },
  };
}

export const growattModbusDriver: InverterDriver = {
  protocolId: 'growatt_modbus',
  name: 'Growatt SPF / MIN / SPH Modbus RTU',

  parseFrame(frame: string | Uint8Array, profile?: InverterModelProfile): NormalizedTelemetry | null {
    try {
      const text = typeof frame === 'string' ? frame : Buffer.from(frame).toString('utf8');
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.growatt0)) {
        return decodeGrowattBlocks(parsed, profile);
      }
      return null;
    } catch {
      return null;
    }
  },
};
