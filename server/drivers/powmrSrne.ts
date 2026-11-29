import type { InverterModelProfile } from '../../src/lib/inverters.js';
import { computePhysicalEfficiency, type InverterDriver, type NormalizedTelemetry } from './types.js';

/** Standard Modbus RTU CRC-16 (poly 0xA001, init 0xFFFF). */
export function modbusCrc16(buf: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      if (crc & 1) crc = (crc >>> 1) ^ 0xa001;
      else crc >>>= 1;
    }
  }
  return crc & 0xffff;
}

export function buildModbusReadHolding(slave: number, startAddr: number, count: number): Uint8Array {
  const frame = new Uint8Array(8);
  frame[0] = slave & 0xff;
  frame[1] = 0x03;
  frame[2] = (startAddr >> 8) & 0xff;
  frame[3] = startAddr & 0xff;
  frame[4] = (count >> 8) & 0xff;
  frame[5] = count & 0xff;
  const crc = modbusCrc16(frame.subarray(0, 6));
  frame[6] = crc & 0xff;
  frame[7] = (crc >> 8) & 0xff;
  return frame;
}

export interface PowMrRegisterBlocks {
  /** 16 registers starting at 0x0100 (SoC, BattV, BattA, PV V/A/W...) */
  b0: number[];
  /** 16 registers starting at 0x0210 (MachineState, DC Bus, Mains, AC Out, AC Charge Amps...) */
  b1: number[];
  /** Optional 6 registers starting at 0x0220 (Temperatures) */
  b2?: number[];
}

const SRNE_MODES: Record<number, string> = {
  0: 'Power On',
  1: 'Standby',
  2: 'Mains Bypass',
  3: 'Off-Grid',
  4: 'Bypass',
  5: 'Charging',
  6: 'Fault',
};

function toSigned16(v: number): number {
  return v >= 0x8000 ? v - 0x10000 : v;
}

/**
 * Decodes PowMr / SRNE Modbus RTU register blocks into normalized telemetry.
 * Incorporates verified LMV3K24V-H hardware quirks:
 *   - 0x021E (b1[14]) is true AC charge amps (not 0x0219)
 *   - DC-bus energy balance derives battery discharge amps when 0x0102 under-reports
 */
export function decodePowMrBlocks(
  blocks: PowMrRegisterBlocks,
  profile?: InverterModelProfile
): NormalizedTelemetry | null {
  const { b0, b1, b2 } = blocks;
  if (!Array.isArray(b0) || b0.length < 10 || !Array.isArray(b1) || b1.length < 15) {
    return null;
  }

  const batterySoC = Math.max(0, Math.min(100, b0[0]));
  const batteryVolts = Number((b0[1] * 0.1).toFixed(2));
  const rawBattChargeA = Number((toSigned16(b0[2]) * 0.1).toFixed(2));
  const solarVolts = Number((b0[7] * 0.1).toFixed(1));
  const solarAmps = Number((b0[8] * 0.1).toFixed(2));
  const solarWatts = Math.round(b0[9]);

  const machineState = b1[0];
  const dcBusVolts = Number((b1[2] * 0.1).toFixed(1));
  const mainsVolts = Number((b1[3] * 0.1).toFixed(1));
  const mainsAmps = Number((b1[4] * 0.1).toFixed(2));
  const mainsFreq = Number((b1[5] * 0.01).toFixed(2));
  const inverterVolts = Number((b1[6] * 0.1).toFixed(1));
  const inverterAmps = Number((b1[7] * 0.1).toFixed(2));
  const gridFreq = Number((b1[8] * 0.01).toFixed(2));
  const inverterWatts = Math.round(b1[11]);
  const apparentVA = Math.round(b1[12]);
  const loadPct = Math.round(b1[13]);
  const acChargeAmps = Number((b1[14] * 0.1).toFixed(2));

  const panelTemp = b2 && b2.length >= 2 ? Number((toSigned16(b2[1]) * 0.1).toFixed(1)) : undefined;

  const mode = SRNE_MODES[machineState] || 'Hybrid';
  const invertingActive = machineState === 3 || (machineState !== 2 && machineState !== 4 && inverterWatts >= 18);
  const { efficiency, lossWatts } = computePhysicalEfficiency(
    inverterWatts,
    profile?.ratedAcWatts ?? 3000,
    profile?.idleTareWatts ?? 28,
    invertingActive
  );

  // Derive net battery current (negative = charging, positive = discharging)
  let batteryAmps = -rawBattChargeA;
  if (invertingActive && batteryVolts > 10) {
    const dcDemandW = inverterWatts + lossWatts;
    const netDcDrawW = dcDemandW - solarWatts;
    if (netDcDrawW > 0 && rawBattChargeA <= 0.2) {
      batteryAmps = Number((netDcDrawW / batteryVolts).toFixed(2));
    }
  } else if (acChargeAmps > 0.2) {
    batteryAmps = Number((-Math.max(acChargeAmps, rawBattChargeA)).toFixed(2));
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
    systemMode: machineState === 3 ? 'off-grid' : 'hybrid',
    weather: 'unknown',
    extra: {
      protocol: 'powmr_srne',
      mode,
      machineState,
      dcBusVolts,
      mainsVolts,
      mainsAmps,
      mainsFreq,
      apparentVA,
      loadPct,
      acChargeAmps,
    },
  };
}

export const powmrSrneDriver: InverterDriver = {
  protocolId: 'powmr_srne',
  name: 'PowMr / SRNE Modbus RTU',

  parseFrame(frame: string | Uint8Array, profile?: InverterModelProfile): NormalizedTelemetry | null {
    try {
      const text = typeof frame === 'string' ? frame : Buffer.from(frame).toString('utf8');
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.b0) && Array.isArray(parsed.b1)) {
        return decodePowMrBlocks(parsed, profile);
      }
      return null;
    } catch {
      return null;
    }
  },
};
