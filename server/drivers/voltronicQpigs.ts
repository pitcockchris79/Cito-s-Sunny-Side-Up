import type { InverterModelProfile } from '../../src/lib/inverters.js';
import { computePhysicalEfficiency, type InverterDriver, type NormalizedTelemetry } from './types.js';

/**
 * Voltronic / Axpert / MPP Solar / EG4 3000EHV (PI30) XMODEM CRC-16.
 * Applies Voltronic's reserved-byte escape rule (0x28 '(', 0x0D CR, 0x0A LF -> +1).
 */
export function voltronicCrc16(input: string | Uint8Array): number {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'ascii') : input;
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  let hi = (crc >> 8) & 0xff;
  let lo = crc & 0xff;
  if (hi === 0x28 || hi === 0x0d || hi === 0x0a) hi = (hi + 1) & 0xff;
  if (lo === 0x28 || lo === 0x0d || lo === 0x0a) lo = (lo + 1) & 0xff;
  return (hi << 8) | lo;
}

export function buildVoltronicCommand(cmd: string): Uint8Array {
  const payload = Buffer.from(cmd, 'ascii');
  const crc = voltronicCrc16(payload);
  const out = new Uint8Array(payload.length + 3);
  out.set(payload, 0);
  out[payload.length] = (crc >> 8) & 0xff;
  out[payload.length + 1] = crc & 0xff;
  out[payload.length + 2] = 0x0d; // CR
  return out;
}

const QPIWS_WARNINGS: Array<[number, string]> = [
  [1, 'Inverter fault'],
  [2, 'Bus over-voltage'],
  [3, 'Bus under-voltage'],
  [4, 'Bus soft-start fail'],
  [5, 'Line fail'],
  [6, 'OPV short'],
  [7, 'Inverter voltage too low'],
  [8, 'Inverter voltage too high'],
  [9, 'Over-temperature'],
  [10, 'Fan locked'],
  [11, 'Battery voltage high'],
  [12, 'Battery low alarm'],
  [14, 'Battery under-shutdown'],
  [16, 'Overload'],
  [17, 'EEPROM fault'],
  [18, 'Inverter over-current'],
  [19, 'Inverter soft-start fail'],
  [20, 'Self-test fail'],
  [21, 'OP DC voltage over'],
  [22, 'Battery open'],
  [23, 'Current sensor fail'],
  [24, 'Battery short'],
  [25, 'Power limit'],
  [26, 'PV voltage high'],
];

export function decodeQpiwsWarnings(bitstring: string): string[] {
  const clean = bitstring.replace(/^\(/, '').trim();
  const active: string[] = [];
  for (const [idx, label] of QPIWS_WARNINGS) {
    if (idx < clean.length && clean[idx] === '1') {
      active.push(label);
    }
  }
  return active;
}

/**
 * Parses a standard Voltronic PI30 `QPIGS` response:
 *   (BBB.B CC.C DDD.D EE.E FFFF GGGG HHH III JJ.JJ KKK OOO TTTT EEEE UUU.U WW.WW PPPPP b7..b0 [QQ VV MMMMM ...]
 *
 * Fields:
 *   [0]  Grid Voltage (V)
 *   [1]  Grid Frequency (Hz)
 *   [2]  AC Output Voltage (V)
 *   [3]  AC Output Frequency (Hz)
 *   [4]  AC Output Apparent Power (VA)
 *   [5]  AC Output Active Power (W)
 *   [6]  Output Load Percent (%)
 *   [7]  BUS Voltage (V)
 *   [8]  Battery Voltage (V)
 *   [9]  Battery Charging Current (A)
 *   [10] Battery Capacity / SoC (%)
 *   [11] Inverter Heat Sink Temp (°C)
 *   [12] PV Input Current for Battery (A, often 0.1A or 1A depending on model)
 *   [13] PV Input Voltage (V)
 *   [14] Battery Voltage from SCC (V)
 *   [15] Battery Discharge Current (A)
 *   [16] Device Status 8-bit string (b7..b0)
 *   [19] PV Charging Power (W) — optional on newer PI30 units
 */
export const voltronicQpigsDriver: InverterDriver = {
  protocolId: 'voltronic_qpigs',
  name: 'Voltronic / Axpert PI30 (QPIGS)',

  parseFrame(frame: string | Uint8Array, profile?: InverterModelProfile): NormalizedTelemetry | null {
    const raw = typeof frame === 'string' ? frame : Buffer.from(frame).toString('latin1');
    const start = raw.indexOf('(');
    if (start < 0) return null;

    // Strip optional trailing CRC + CR by splitting on whitespace and keeping ASCII tokens
    const body = raw.slice(start + 1).replace(/[\r\n].*$/, '').trim();
    const parts = body.split(/\s+/);
    if (parts.length < 17) return null;

    const num = (idx: number): number => {
      const v = Number(parts[idx]);
      return Number.isFinite(v) ? v : 0;
    };

    const mainsVolts = num(0);
    const mainsFreq = num(1);
    const inverterVolts = num(2);
    const gridFreq = num(3);
    const apparentVA = Math.round(num(4));
    const inverterWatts = Math.round(num(5));
    const loadPct = Math.round(num(6));
    const dcBusVolts = num(7);
    const batteryVolts = num(8);
    const battChargeAmps = num(9);
    const batterySoC = Math.round(Math.max(0, Math.min(100, num(10))));
    const panelTemp = num(11);
    const pvInputAmpsRaw = num(12);
    const solarVolts = num(13);
    const battDischargeAmps = num(15);
    const statusBits = parts[16] || '00000000';

    // Some PI30 models report field [19] as direct PV watts; otherwise estimate from PV V*A or batt V*A
    let solarWatts = 0;
    if (parts.length >= 20 && Number.isFinite(Number(parts[19])) && Number(parts[19]) >= 0) {
      solarWatts = Math.round(Number(parts[19]));
    } else if (solarVolts > 5 && pvInputAmpsRaw > 0) {
      solarWatts = Math.round(solarVolts * pvInputAmpsRaw);
    }
    const solarAmps = solarVolts > 5 ? Number((solarWatts / solarVolts).toFixed(2)) : Number(pvInputAmpsRaw.toFixed(2));

    // Convention: negative = charging, positive = discharging
    const batteryAmps = Number((battDischargeAmps - battChargeAmps).toFixed(2));
    const inverterAmps = inverterVolts > 10 ? Number((apparentVA / inverterVolts).toFixed(2)) : 0;

    // Status bits: b3 (index 4) = Load ON, b1 (index 6) = SCC charging, b0 (index 7) = AC charging
    const loadOn = statusBits.length >= 8 && statusBits[4] === '1';
    const sccCharging = statusBits.length >= 8 && statusBits[6] === '1';
    const acCharging = statusBits.length >= 8 && statusBits[7] === '1';
    const mainsPresent = mainsVolts > 80;

    let mode = 'Standby';
    let systemMode: 'grid-tied' | 'hybrid' | 'off-grid' = 'hybrid';
    if (mainsPresent && acCharging) {
      mode = 'Mains Bypass';
      systemMode = 'hybrid';
    } else if (mainsPresent && battDischargeAmps === 0 && solarWatts < 20 && inverterWatts > 0) {
      mode = 'Mains Bypass';
      systemMode = 'grid-tied';
    } else if (loadOn || inverterWatts > 0) {
      mode = sccCharging ? 'PV + Battery' : 'Battery';
      systemMode = 'off-grid';
    }

    const invertingActive = mode !== 'Mains Bypass' && mode !== 'Standby';
    const { efficiency, lossWatts } = computePhysicalEfficiency(
      inverterWatts,
      profile?.ratedAcWatts ?? 3000,
      profile?.idleTareWatts ?? 35,
      invertingActive
    );

    return {
      timestamp: new Date().toISOString(),
      solarVolts: Number(solarVolts.toFixed(1)),
      solarAmps,
      solarWatts,
      inverterVolts: Number(inverterVolts.toFixed(1)),
      inverterAmps,
      inverterWatts,
      efficiency,
      lossWatts,
      panelTemp,
      gridFreq: Number(gridFreq.toFixed(2)),
      batterySoC,
      batteryVolts: Number(batteryVolts.toFixed(2)),
      batteryAmps,
      systemMode,
      weather: 'unknown',
      extra: {
        protocol: 'voltronic_qpigs',
        mode,
        mainsVolts,
        mainsFreq,
        apparentVA,
        loadPct,
        dcBusVolts,
        battChargeAmps,
        battDischargeAmps,
        acCharging,
        sccCharging,
      },
    };
  },
};
