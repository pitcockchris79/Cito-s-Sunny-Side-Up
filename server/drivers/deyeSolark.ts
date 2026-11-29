import type { InverterModelProfile } from '../../src/lib/inverters.js';
import { computePhysicalEfficiency, type InverterDriver, type NormalizedTelemetry } from './types.js';

function toSigned16(v: number): number {
  return v >= 0x8000 ? v - 0x10000 : v;
}

export interface DeyeRegisterMap {
  /** Holding register map keyed by decimal address (90..195) */
  deyeRegs: Record<string, number>;
}

/**
 * Decodes Deye / Sol-Ark / SunSynk Holding Registers (FC 0x03):
 *   90:  DC Transformer Temp (0.1°C, offset -1000)
 *   91:  Radiator / Heatsink Temp (0.1°C, offset -1000)
 *   109: PV1 Voltage (0.1V), 110: PV1 Current (0.1A)
 *   111: PV2 Voltage (0.1V), 112: PV2 Current (0.1A)
 *   150: Grid Voltage L1 (0.1V), 169: Grid Total Power (signed W)
 *   175: Inverter Output Power (signed W), 178: Load Total Power (W)
 *   182: Battery SoC (%), 183: Battery Voltage (0.01V)
 *   186: PV1 Power (W), 187: PV2 Power (W)
 *   190: Battery Power (signed W; + = discharge, - = charge)
 *   191: Battery Current (signed 0.01A)
 *   192: Load Frequency (0.01Hz)
 */
export function decodeDeyeSolark(
  map: DeyeRegisterMap,
  profile?: InverterModelProfile
): NormalizedTelemetry | null {
  const regs = map.deyeRegs;
  if (!regs || typeof regs !== 'object') return null;
  const g = (addr: number): number => {
    const v = regs[String(addr)];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  if (regs['183'] === undefined && regs['178'] === undefined && regs['186'] === undefined) {
    return null;
  }

  const pv1V = g(109) * 0.1;
  const pv2V = g(111) * 0.1;
  const pv1W = g(186) || Math.round(pv1V * g(110) * 0.1);
  const pv2W = g(187) || Math.round(pv2V * g(112) * 0.1);
  const solarWatts = Math.round(pv1W + pv2W);
  const activePvV = [pv1V, pv2V].filter((v) => v > 10);
  const solarVolts = activePvV.length > 0
    ? Number((activePvV.reduce((a, b) => a + b, 0) / activePvV.length).toFixed(1))
    : 0;
  const solarAmps = solarVolts > 5 ? Number((solarWatts / solarVolts).toFixed(2)) : 0;

  const batterySoC = Math.max(0, Math.min(100, Math.round(g(182))));
  const batteryVolts = Number((g(183) * 0.01).toFixed(2));
  const battPowerW = toSigned16(g(190));
  const batteryAmps = regs['191'] !== undefined
    ? Number((toSigned16(g(191)) * 0.01).toFixed(2))
    : (batteryVolts > 10 ? Number((battPowerW / batteryVolts).toFixed(2)) : 0);

  const mainsVolts = Number((g(150) * 0.1).toFixed(1));
  const gridPowerW = toSigned16(g(169)); // positive = import from grid, negative = export
  const loadWatts = Math.round(g(178) || Math.max(0, toSigned16(g(175))));
  const inverterVolts = mainsVolts > 50 ? mainsVolts : (profile?.acNominalVolts ?? 240);
  const inverterAmps = inverterVolts > 10 ? Number((loadWatts / inverterVolts).toFixed(2)) : 0;
  const gridFreq = regs['192'] !== undefined ? Number((g(192) * 0.01).toFixed(2)) : 60;
  const panelTemp = regs['91'] !== undefined ? Number(((g(91) - 1000) * 0.1).toFixed(1)) : undefined;

  const mainsBypass = gridPowerW > 20 && battPowerW <= 0 && solarWatts < 20;
  const invertingActive = !mainsBypass && loadWatts >= 18;
  const { efficiency, lossWatts } = computePhysicalEfficiency(
    loadWatts,
    profile?.ratedAcWatts ?? 9000,
    profile?.idleTareWatts ?? 60,
    invertingActive
  );

  return {
    timestamp: new Date().toISOString(),
    solarVolts,
    solarAmps,
    solarWatts,
    inverterVolts,
    inverterAmps,
    inverterWatts: loadWatts,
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
      protocol: 'deye_solark',
      mode: mainsBypass ? 'MAINS BYPASS' : (solarWatts > 20 ? 'HYBRID SOLAR' : 'INVERTER / BATTERY'),
      mainsBypass,
      mainsVolts,
      mainsWatts: Math.max(0, gridPowerW),
      gridExportWatts: Math.max(0, -gridPowerW),
      pv1Watts: pv1W,
      pv2Watts: pv2W,
      battPowerWatts: battPowerW,
    },
  };
}

export const deyeSolarkDriver: InverterDriver = {
  protocolId: 'deye_solark',
  name: 'Deye / Sol-Ark / SunSynk Modbus RTU',

  parseFrame(frame: string | Uint8Array, profile?: InverterModelProfile): NormalizedTelemetry | null {
    try {
      const text = typeof frame === 'string' ? frame : Buffer.from(frame).toString('utf8');
      const parsed = JSON.parse(text);
      if (parsed && parsed.deyeRegs && typeof parsed.deyeRegs === 'object') {
        return decodeDeyeSolark(parsed, profile);
      }
      return null;
    } catch {
      return null;
    }
  },
};
