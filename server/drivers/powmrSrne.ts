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

import {
  SRNE_CHARGER_PRIORITY_CODES,
  SRNE_OUTPUT_PRIORITY_CODES,
  decodeChargeState,
  decodeMachineState,
  formatFaultSummary,
  parseActiveFaultCodes,
} from '../../src/lib/powmrTelemetry.js';

export interface PowMrRegisterBlocks {
  /** 16 registers starting at 0x0100 (SoC, BattV, BattA, BattTemp, PV V/A/W, ChargeState, TotalChargeW) */
  b0: number[];
  /** 16 registers starting at 0x0210 (MachineState, DC Bus, Mains, AC Out, LoadCurrA, LoadW/VA, LineChgCurr, Load%) */
  b1: number[];
  /** Optional 6 registers starting at 0x0220 (DC-DC Temp, Inv Temp, Transformer Temp, Ambient Temp, Ibuck1) */
  b2?: number[];
  /** Optional 4 registers starting at 0x0204 (CurrFcode[0..3] active fault codes) */
  bFault?: number[];
  /** Optional 19 registers starting at 0xF02D (daily/cumulative energy & Ah counters) */
  bStats?: number[];
  /** Optional active inverter settings readback */
  bCfg?: {
    outputPriority?: number;      // 0xE204
    maxAcChargeAmps?: number;     // 0xE205 (raw 0.1A)
    maxTotalChargeAmps?: number;  // 0xE20A (raw 0.1A)
    chargerPriority?: number;     // 0xE20F
    ratedBattVolts?: number;      // 0xE003 (12/24/36/48)
    batteryType?: number;         // 0xE004
    boostVoltsRaw?: number;       // 0xE008 (12V-norm 0.1V)
    floatVoltsRaw?: number;       // 0xE009 (12V-norm 0.1V)
    battToUtilRaw?: number;       // 0xE01B (12V-norm 0.1V)
    utilToBattRaw?: number;       // 0xE022 (12V-norm 0.1V)
  };
}

function toSigned16(v: number): number {
  return v >= 0x8000 ? v - 0x10000 : v;
}

function decodeOptionalTempC(raw: number | undefined): number | undefined {
  if (raw === undefined || raw === 0 || raw === 0xffff) return undefined;
  const c = Number((toSigned16(raw) * 0.1).toFixed(1));
  if (c < -40 || c > 125) return undefined;
  return c;
}

/** SRNE stores 32-bit counters in little-endian word order (low word at lower address). */
function u32LeWords(lo: number, hi: number): number {
  return ((hi & 0xffff) * 65536) + (lo & 0xffff);
}

/**
 * Decodes PowMr / SRNE Modbus RTU register blocks into normalized telemetry.
 * Verified against SRNE Energy Storage Inverter Modbus Protocol V1.7–V1.96:
 *   - 0x0102 (b0[2]) is signed int16 (0.1A): positive = discharging, negative = charging
 *   - 0x0103 (b0[3]) is signed int16 (0.1°C): battery temperature
 *   - 0x010B (b0[11]) is ChargeState (0=Off, 1=Quick/Bulk, 2=Boost CV, 4=Float, 6=Li Activate, 8=Full)
 *   - 0x010E (b0[14]) is ChargePower (1W): total PV + AC charging power
 *   - 0x0204–0x0207 (bFault[0..3]) are active fault codes (0 = clear)
 *   - 0x0210 (b1[0]) is MachineState (0..10; 4=Mains Bypass, 5=Inverter/Battery, 10=Fault)
 *   - 0x0219 (b1[9]) is LoadCurrA (0.1A): AC load output current
 *   - 0x021E (b1[14]) is LineChgCurr (0.1A): true Mains AC battery-side charging current
 *   - 0x021F (b1[15]) is LoadRatioA (1%): AC load percentage
 *   - 0x0220–0x0223 (b2[0..3]) are signed 0.1°C temps: DC-DC, DC-AC, Transformer, Ambient
 *   - 0x0224 (b2[4]) is Ibuck1 (0.1A): PV MPPT battery-side charging current
 *   - DC-bus energy balance derives battery discharge amps when 0x0102 under-reports
 */
export function decodePowMrBlocks(
  blocks: PowMrRegisterBlocks,
  profile?: InverterModelProfile
): NormalizedTelemetry | null {
  const { b0, b1, b2, bFault, bStats, bCfg } = blocks;
  if (!Array.isArray(b0) || b0.length < 10 || !Array.isArray(b1) || b1.length < 15) {
    return null;
  }

  const batterySoC = Math.max(0, Math.min(100, b0[0]));
  const batteryVolts = Number((b0[1] * 0.1).toFixed(2));
  // Matches SRNE spec, ESP32 firmware & Python bridge: + = discharging, - = charging
  const rawBattA = Number((toSigned16(b0[2]) * 0.1).toFixed(2));
  const batteryTempC = b0.length >= 4 ? decodeOptionalTempC(b0[3]) : undefined;
  const solarVolts = Number((b0[7] * 0.1).toFixed(1));
  const solarAmps = Number((b0[8] * 0.1).toFixed(2));
  const pv1Watts = Math.round(b0[9]);
  const pvTotalWatts = b0.length >= 11 && b0[10] > 0 ? Math.round(b0[10]) : pv1Watts;
  const solarWatts = Math.max(pv1Watts, pvTotalWatts);
  const chargeState = b0.length >= 12 ? b0[11] : undefined;
  const chargeStateLabel = chargeState !== undefined ? decodeChargeState(chargeState) : undefined;
  const totalChargeWatts = b0.length >= 15 ? Math.round(b0[14]) : undefined;

  const machineState = b1[0];
  const dcBusVolts = Number((b1[2] * 0.1).toFixed(1));
  const mainsVolts = Number((b1[3] * 0.1).toFixed(1));
  const mainsAmps = Number((b1[4] * 0.1).toFixed(2));
  const mainsFreq = Number((b1[5] * 0.01).toFixed(2));
  const inverterVolts = Number((b1[6] * 0.1).toFixed(1));
  const inverterInductiveAmps = Number((b1[7] * 0.1).toFixed(2));
  const gridFreq = Number((b1[8] * 0.01).toFixed(2));
  const loadAmps = Number((b1[9] * 0.1).toFixed(2));
  const inverterAmps = loadAmps > 0 ? loadAmps : inverterInductiveAmps;
  const inverterWatts = Math.round(b1[11]);
  const apparentVA = Math.round(b1[12]);
  const loadPct = Math.round((b1.length >= 16 && b1[15] > 0) ? b1[15] : (b1[13] ?? 0));
  const acChargeAmps = (mainsAmps >= 0.1 || mainsVolts >= 50) ? Number((b1[14] * 0.1).toFixed(2)) : 0;
  const acChargeWatts = acChargeAmps > 0 && batteryVolts > 5
    ? Math.round(acChargeAmps * batteryVolts)
    : 0;

  const dcdcTempC = b2 && b2.length >= 1 ? Number((toSigned16(b2[0]) * 0.1).toFixed(1)) : undefined;
  const panelTemp = b2 && b2.length >= 2 ? Number((toSigned16(b2[1]) * 0.1).toFixed(1)) : undefined;
  const transformerTempC = b2 && b2.length >= 3 ? decodeOptionalTempC(b2[2]) : undefined;
  const ambientTempC = b2 && b2.length >= 4 ? decodeOptionalTempC(b2[3]) : undefined;
  const pvBattChargeAmps = b2 && b2.length >= 5 ? Number((b2[4] * 0.1).toFixed(2)) : undefined;

  const mainsBypass = machineState === 4;
  const mode = decodeMachineState(machineState);
  const invertingActive = !mainsBypass && (
    machineState === 3 ||
    machineState === 5 ||
    machineState === 6 ||
    inverterWatts >= 18
  );
  const { efficiency, lossWatts } = computePhysicalEfficiency(
    inverterWatts,
    profile?.ratedAcWatts ?? 3000,
    profile?.idleTareWatts ?? 28,
    invertingActive
  );

  // Net battery current (negative = charging, positive = discharging)
  let batteryAmps = rawBattA;
  if (invertingActive && batteryVolts > 10) {
    const dcDemandW = inverterWatts + lossWatts;
    const netDcDrawW = dcDemandW - solarWatts;
    if (netDcDrawW > 0 && Math.abs(rawBattA) <= 0.2) {
      batteryAmps = Number((netDcDrawW / batteryVolts).toFixed(2));
    }
  } else if (acChargeAmps > 0.2) {
    batteryAmps = Number((-Math.max(acChargeAmps, Math.abs(rawBattA))).toFixed(2));
  }

  const mainsVA = Math.round(mainsVolts * mainsAmps);
  const mainsWatts = mainsBypass ? Math.round(inverterWatts + acChargeWatts) : Math.round(acChargeWatts);

  const activeFaults = Array.isArray(bFault) ? parseActiveFaultCodes(bFault) : undefined;

  const statsExtra: Record<string, number> = {};
  if (Array.isArray(bStats) && bStats.length >= 17) {
    statsExtra.invBattChgTodayAh = bStats[0];
    statsExtra.invBattDischgTodayAh = bStats[1];
    statsExtra.invPvTodayKwh = Number((bStats[2] * 0.1).toFixed(2));
    statsExtra.invLoadTodayKwh = Number((bStats[3] * 0.1).toFixed(2));
    statsExtra.invWorkDaysTotal = bStats[4];
    statsExtra.invPvTotalKwh = Number((u32LeWords(bStats[11], bStats[12]) * 0.1).toFixed(1));
    statsExtra.invLoadTotalKwh = Number((u32LeWords(bStats[13], bStats[14]) * 0.1).toFixed(1));
    statsExtra.invMainsChgTodayAh = bStats[15];
    statsExtra.invMainsTodayKwh = Number((bStats[16] * 0.1).toFixed(2));
    if (bStats.length >= 19) {
      statsExtra.invBypassTodayMin = bStats[18];
    }
  }

  const cfgExtra: Record<string, number | string> = {};
  if (bCfg) {
    const ratedV = bCfg.ratedBattVolts && bCfg.ratedBattVolts >= 12
      ? bCfg.ratedBattVolts
      : (profile?.nominalVolts ?? 24);
    const mult = ratedV / 12;
    if (bCfg.ratedBattVolts !== undefined) cfgExtra.cfgRatedBattVolts = bCfg.ratedBattVolts;
    if (bCfg.batteryType !== undefined) cfgExtra.cfgBatteryType = bCfg.batteryType;
    if (bCfg.outputPriority !== undefined) {
      cfgExtra.cfgOutputPriority = bCfg.outputPriority;
      cfgExtra.cfgOutputPriorityCode = SRNE_OUTPUT_PRIORITY_CODES[bCfg.outputPriority] ?? String(bCfg.outputPriority);
    }
    if (bCfg.chargerPriority !== undefined) {
      cfgExtra.cfgChargerPriority = bCfg.chargerPriority;
      cfgExtra.cfgChargerPriorityCode = SRNE_CHARGER_PRIORITY_CODES[bCfg.chargerPriority] ?? String(bCfg.chargerPriority);
    }
    if (bCfg.maxAcChargeAmps !== undefined) {
      cfgExtra.cfgMaxAcChargeAmps = Number((bCfg.maxAcChargeAmps * 0.1).toFixed(1));
    }
    if (bCfg.maxTotalChargeAmps !== undefined) {
      cfgExtra.cfgMaxTotalChargeAmps = Number((bCfg.maxTotalChargeAmps * 0.1).toFixed(1));
    }
    if (bCfg.boostVoltsRaw !== undefined && bCfg.boostVoltsRaw > 0) {
      cfgExtra.cfgBoostVolts = Number((bCfg.boostVoltsRaw * 0.1 * mult).toFixed(1));
    }
    if (bCfg.floatVoltsRaw !== undefined && bCfg.floatVoltsRaw > 0) {
      cfgExtra.cfgFloatVolts = Number((bCfg.floatVoltsRaw * 0.1 * mult).toFixed(1));
    }
    if (bCfg.battToUtilRaw !== undefined && bCfg.battToUtilRaw > 0) {
      cfgExtra.cfgBattToUtilVolts = Number((bCfg.battToUtilRaw * 0.1 * mult).toFixed(1));
    }
    if (bCfg.utilToBattRaw !== undefined && bCfg.utilToBattRaw > 0) {
      cfgExtra.cfgUtilToBattVolts = Number((bCfg.utilToBattRaw * 0.1 * mult).toFixed(1));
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
    systemMode: machineState === 3 ? 'off-grid' : 'hybrid',
    weather: 'unknown',
    extra: {
      protocol: 'powmr_srne',
      mode,
      mainsBypass,
      inverterOn: invertingActive,
      machineState,
      dcBusVolts,
      mainsVolts,
      mainsAmps,
      mainsFreq,
      mainsWatts,
      mainsVA,
      inverterInductiveAmps,
      loadAmps,
      apparentVA,
      loadPct,
      acChargeAmps,
      acChargeWatts,
      ...(chargeState !== undefined ? { chargeState, chargeStateLabel } : {}),
      ...(totalChargeWatts !== undefined ? { totalChargeWatts } : {}),
      ...(batteryTempC !== undefined ? { batteryTempC } : {}),
      ...(dcdcTempC !== undefined ? { dcdcTempC } : {}),
      ...(panelTemp !== undefined ? { heatsinkTempC: panelTemp } : {}),
      ...(transformerTempC !== undefined ? { transformerTempC } : {}),
      ...(ambientTempC !== undefined ? { ambientTempC } : {}),
      ...(pvBattChargeAmps !== undefined ? { pvBattChargeAmps } : {}),
      ...(activeFaults !== undefined
        ? {
            faultCodes: activeFaults.join(','),
            faultCodeCount: activeFaults.length,
            faultSummary: formatFaultSummary(activeFaults),
          }
        : {}),
      ...statsExtra,
      ...cfgExtra,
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
