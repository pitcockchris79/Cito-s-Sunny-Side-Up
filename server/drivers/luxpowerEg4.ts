import type { InverterModelProfile } from '../../src/lib/inverters.js';
import { modbusCrc16 } from './powmrSrne.js';
import { computePhysicalEfficiency, type InverterDriver, type NormalizedTelemetry } from './types.js';

/** Build Modbus RTU FC 0x04 (Read Input Registers) frame for LuxPower / EG4. */
export function buildModbusReadInput(slave: number, startAddr: number, count: number): Uint8Array {
  const frame = new Uint8Array(8);
  frame[0] = slave & 0xff;
  frame[1] = 0x04;
  frame[2] = (startAddr >> 8) & 0xff;
  frame[3] = startAddr & 0xff;
  frame[4] = (count >> 8) & 0xff;
  frame[5] = count & 0xff;
  const crc = modbusCrc16(frame.subarray(0, 6));
  frame[6] = crc & 0xff;
  frame[7] = (crc >> 8) & 0xff;
  return frame;
}

const LUX_STATUS: Record<number, string> = {
  0x00: 'Standby',
  0x01: 'Fault',
  0x02: 'Programming',
  0x04: 'PV On-Grid',
  0x08: 'PV Charge',
  0x0c: 'PV + Grid Charge',
  0x10: 'Off-Grid / EPS',
  0x14: 'PV + Off-Grid',
  0x20: 'AC Charge',
  0x40: 'PV + AC Bypass',
  0x80: 'Fault',
};

export interface LuxPowerInputBlock {
  /** Input registers 0..39 (FC 0x04) */
  input0: number[];
  /** Optional input registers 64..69 (temperatures) */
  input64?: number[];
}

/**
 * Decodes EG4 / LuxPower (6000XP, 18kPV, FlexBOSS21) Modbus Input Registers (0..39).
 */
export function decodeLuxPowerBlocks(
  blocks: LuxPowerInputBlock,
  profile?: InverterModelProfile
): NormalizedTelemetry | null {
  const r = blocks.input0;
  if (!Array.isArray(r) || r.length < 28) return null;

  const statusCode = r[0] & 0xff;
  const pv1V = r[1] * 0.1;
  const pv2V = r[2] * 0.1;
  const pv3V = r[3] * 0.1;
  const batteryVolts = Number((r[4] * 0.1).toFixed(2));
  const batterySoC = Math.max(0, Math.min(100, r[5] & 0xff));
  const batterySoH = (r[5] >> 8) & 0xff;

  const pv1W = r[7] || 0;
  const pv2W = r[8] || 0;
  const pv3W = r[9] || 0;
  const solarWatts = Math.round(pv1W + pv2W + pv3W);
  const activePvVolts = [pv1V, pv2V, pv3V].filter((v) => v > 10);
  const solarVolts = activePvVolts.length > 0
    ? Number((activePvVolts.reduce((a, b) => a + b, 0) / activePvVolts.length).toFixed(1))
    : 0;
  const solarAmps = solarVolts > 5 ? Number((solarWatts / solarVolts).toFixed(2)) : 0;

  const battChargeW = r[10] || 0;
  const battDischargeW = r[11] || 0;
  // Convention: negative = charging, positive = discharging
  const netBattW = battDischargeW - battChargeW;
  const batteryAmps = batteryVolts > 10 ? Number((netBattW / batteryVolts).toFixed(2)) : 0;

  const mainsVolts = Number((r[12] * 0.1).toFixed(1));
  const mainsFreq = Number((r[15] * 0.01).toFixed(2));
  const invPowerW = r[16] || 0;
  const acChargeW = r[17] || 0;
  const epsVolts = Number((r[20] * 0.1).toFixed(1));
  const epsFreq = Number((r[23] * 0.01).toFixed(2));
  const epsWatts = r[24] || 0;
  const epsVA = r[25] || 0;
  const gridExportW = r[26] || 0;
  const gridImportW = r[27] || 0;

  const inverterWatts = Math.round(epsWatts > 0 ? epsWatts : invPowerW);
  const inverterVolts = epsVolts > 50 ? epsVolts : mainsVolts;
  const gridFreq = epsFreq > 40 ? epsFreq : mainsFreq;
  const apparentVA = Math.round(epsVA > 0 ? epsVA : inverterWatts);
  const inverterAmps = inverterVolts > 10 ? Number((apparentVA / inverterVolts).toFixed(2)) : 0;

  const panelTemp = blocks.input64 && blocks.input64.length >= 2
    ? Number(blocks.input64[1])
    : undefined;

  const mode = LUX_STATUS[statusCode] || 'Hybrid';
  const mainsBypass = gridImportW > 10 && battDischargeW === 0 && solarWatts < 20;
  const invertingActive = !mainsBypass && inverterWatts >= 18;
  const { efficiency, lossWatts } = computePhysicalEfficiency(
    inverterWatts,
    profile?.ratedAcWatts ?? 6000,
    profile?.idleTareWatts ?? 50,
    invertingActive
  );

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
      protocol: 'luxpower_eg4',
      mode,
      statusCode,
      mainsBypass,
      mainsVolts,
      mainsFreq,
      mainsWatts: gridImportW,
      acChargeWatts: acChargeW,
      gridExportWatts: gridExportW,
      apparentVA,
      pv1Watts: pv1W,
      pv2Watts: pv2W,
      pv3Watts: pv3W,
      batterySoH: batterySoH > 0 ? batterySoH : undefined,
    },
  };
}

export const luxpowerEg4Driver: InverterDriver = {
  protocolId: 'luxpower_eg4',
  name: 'EG4 / LuxPower Modbus RTU',

  parseFrame(frame: string | Uint8Array, profile?: InverterModelProfile): NormalizedTelemetry | null {
    try {
      const text = typeof frame === 'string' ? frame : Buffer.from(frame).toString('utf8');
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.input0)) {
        return decodeLuxPowerBlocks(parsed, profile);
      }
      return null;
    } catch {
      return null;
    }
  },
};
