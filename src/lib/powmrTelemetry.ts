/**
 * Shared SRNE / PowMr POW-LVM3K-24V-H Runtime Telemetry Decoders
 *
 * Verified against:
 *   - SRNE Energy Storage Inverter Modbus RTU Protocol V1.7–V1.96
 *   - PowMr POW-LVM3K-24V-H User Manual (Fault Code Meaning pp. 37–39)
 */

export interface PowMrFaultDefinition {
  code: number;
  name: string;
  affectsOutput: boolean;
  description: string;
  remedy: string;
}

/**
 * SRNE Register 0x0210 (MachineState) — verified SRNE Protocol V1.5–V1.96 p.10
 */
export const SRNE_MACHINE_STATES: Record<number, string> = {
  0: 'POWER-ON DELAY',
  1: 'STANDBY',
  2: 'INITIALIZING',
  3: 'SOFT START',
  4: 'MAINS BYPASS',
  5: 'INVERTER / BATTERY',
  6: 'INV → MAINS',
  7: 'MAINS → INV',
  8: 'BATTERY ACTIVATION',
  9: 'MANUAL SHUTDOWN',
  10: 'FAULT',
};

/**
 * SRNE Register 0x010B (ChargeState) — verified SRNE Protocol V1.96 p.9
 */
export const SRNE_CHARGE_STATES: Record<number, string> = {
  0: 'Charge Off',
  1: 'Quick / Bulk',
  2: 'Boost / Const Voltage',
  4: 'Float',
  5: 'Reserved',
  6: 'Li Battery Activate',
  8: 'Full',
};

export const SRNE_OUTPUT_PRIORITY_CODES: Record<number, string> = {
  0: 'SOL',
  1: 'UTI',
  2: 'SBU',
  3: 'MIX',
};

export const SRNE_CHARGER_PRIORITY_CODES: Record<number, string> = {
  0: 'CSO',
  1: 'CUB',
  2: 'SNU',
  3: 'OSO',
};

/**
 * Official PowMr POW-LVM3K-24V-H / SRNE Fault Codes (Registers 0x0204–0x0207).
 * Code 0 means no active fault in that slot.
 */
export const POWMR_FAULT_CODES: Record<number, PowMrFaultDefinition> = {
  1: {
    code: 1,
    name: 'BatVoltLow',
    affectsOutput: false,
    description: 'Battery undervoltage alarm (below [14] threshold).',
    remedy: 'Charge the battery until voltage rises above [35] recovery point.',
  },
  2: {
    code: 2,
    name: 'BatOverCurrSw',
    affectsOutput: true,
    description: 'Battery discharge average current overcurrent (software protection).',
    remedy: 'Reduce AC load and verify battery cable sizing and BMS discharge limit.',
  },
  3: {
    code: 3,
    name: 'BatOpen',
    affectsOutput: true,
    description: 'Battery not-connected alarm.',
    remedy: 'Check battery breaker, fuse, terminal tightness, or BMS disconnect state.',
  },
  4: {
    code: 4,
    name: 'BatLowEod',
    affectsOutput: true,
    description: 'Battery undervoltage stop-discharge protection (below [12] cutoff).',
    remedy: 'Charge battery above [35] recovery voltage; verify [12]/[14]/[15] settings.',
  },
  5: {
    code: 5,
    name: 'BatOverCurrHw',
    affectsOutput: true,
    description: 'Battery overcurrent hardware protection.',
    remedy: 'Disconnect heavy surge loads and inspect battery/inverter wiring for shorts.',
  },
  6: {
    code: 6,
    name: 'BatOverVolt',
    affectsOutput: true,
    description: 'Battery charging overvoltage protection.',
    remedy: 'Check battery voltage with a multimeter; shut off PV/Mains breakers and check [09]/[11]/BMS.',
  },
  7: {
    code: 7,
    name: 'BusOverVoltHw',
    affectsOutput: true,
    description: 'Internal DC bus overvoltage hardware protection.',
    remedy: 'Power cycle inverter; check PV Voc and sudden heavy inductive load disconnects.',
  },
  8: {
    code: 8,
    name: 'BusOverVoltSw',
    affectsOutput: true,
    description: 'Internal DC bus overvoltage software protection.',
    remedy: 'Check PV open-circuit voltage and battery BMS sudden charge cutoff.',
  },
  9: {
    code: 9,
    name: 'PvVoltHigh',
    affectsOutput: false,
    description: 'PV input overvoltage protection (exceeded 108V / max Voc rating).',
    remedy: 'Measure PV array Voc immediately; reduce series panel count.',
  },
  10: {
    code: 10,
    name: 'PvBuckOCSw',
    affectsOutput: false,
    description: 'PV MPPT buck overcurrent software protection.',
    remedy: 'Check PV array current rating and wiring; normal recovery occurs automatically.',
  },
  11: {
    code: 11,
    name: 'PvBuckOCHw',
    affectsOutput: false,
    description: 'PV MPPT buck overcurrent hardware protection.',
    remedy: 'Disconnect PV breaker, verify array Isc/polarity, and restart unit.',
  },
  12: {
    code: 12,
    name: 'bLineLoss',
    affectsOutput: false,
    description: 'Mains AC input power down / grid lost.',
    remedy: 'Check utility breaker and AC input voltage/frequency.',
  },
  13: {
    code: 13,
    name: 'OverloadBypass',
    affectsOutput: true,
    description: 'AC bypass overload protection.',
    remedy: 'Reduce connected AC loads and restart unit to resume output.',
  },
  14: {
    code: 14,
    name: 'OverloadInverter',
    affectsOutput: true,
    description: 'Inverter AC output overload protection (>3000W / surge limit).',
    remedy: 'Reduce connected AC loads and restart unit (or enable [23] overload auto-restart).',
  },
  15: {
    code: 15,
    name: 'AcOverCurrHw',
    affectsOutput: true,
    description: 'Inverter AC output overcurrent hardware protection.',
    remedy: 'Check for high-inrush motor loads or wiring faults on AC output.',
  },
  17: {
    code: 17,
    name: 'InvShort',
    affectsOutput: true,
    description: 'Inverter AC output short-circuit protection.',
    remedy: 'Disconnect loads, inspect AC output wiring for short circuits, then re-power.',
  },
  19: {
    code: 19,
    name: 'OverTemperMppt',
    affectsOutput: false,
    description: 'MPPT / DC-DC heatsink over-temperature protection.',
    remedy: 'Verify cooling fan operation, clean vents, and ensure ≥200mm clearance.',
  },
  20: {
    code: 20,
    name: 'OverTemperInv',
    affectsOutput: true,
    description: 'Inverter DC-AC heatsink over-temperature protection.',
    remedy: 'Reduce load, verify cooling fans and airflow; resumes automatically once cooled.',
  },
  21: {
    code: 21,
    name: 'FanFail',
    affectsOutput: true,
    description: 'Cooling fan failure.',
    remedy: 'Inspect cooling fans for blockage, debris, or seized bearings.',
  },
  22: {
    code: 22,
    name: 'EEPROM',
    affectsOutput: true,
    description: 'Internal memory (EEPROM) failure.',
    remedy: 'Power cycle unit; contact manufacturer support if persistent.',
  },
  23: {
    code: 23,
    name: 'ModelNumErr',
    affectsOutput: true,
    description: 'Inverter model setting error.',
    remedy: 'Contact manufacturer support to verify firmware/model configuration.',
  },
  26: {
    code: 26,
    name: 'RlyShort',
    affectsOutput: true,
    description: 'Inverted AC output backfills to bypass AC input (relay short).',
    remedy: 'Disconnect AC, PV, and battery; test battery-only startup. If fault persists, AC relay needs service.',
  },
  29: {
    code: 29,
    name: 'BusVoltLow',
    affectsOutput: true,
    description: 'Internal DC bus undervoltage / battery boost circuit failure.',
    remedy: 'Check battery voltage under load and power cycle the inverter.',
  },
  58: {
    code: 58,
    name: 'BmsCommErr',
    affectsOutput: false,
    description: 'Lithium battery BMS communication error.',
    remedy: 'Check RS485/CAN BMS cable, pinout, and settings [32]/[33].',
  },
  60: {
    code: 60,
    name: 'BmsLowTemp',
    affectsOutput: false,
    description: 'BMS reported battery low-temperature alarm.',
    remedy: 'Warm battery above 0°C before charging LiFePO4.',
  },
  61: {
    code: 61,
    name: 'BmsOverTemp',
    affectsOutput: false,
    description: 'BMS reported battery over-temperature alarm.',
    remedy: 'Reduce charge/discharge current and improve battery ventilation.',
  },
  62: {
    code: 62,
    name: 'BmsOverCurr',
    affectsOutput: false,
    description: 'BMS reported battery overcurrent alarm.',
    remedy: 'Lower [07]/[28] charge current limits or reduce AC load.',
  },
  63: {
    code: 63,
    name: 'BmsUnderVolt',
    affectsOutput: false,
    description: 'BMS reported battery cell undervoltage alarm.',
    remedy: 'Recharge battery and verify cell balance.',
  },
};

export function decodeMachineState(code: number | undefined | null): string {
  if (code === undefined || code === null || !Number.isFinite(code)) return 'UNKNOWN';
  return SRNE_MACHINE_STATES[code] ?? `STATE ${code}`;
}

export function decodeChargeState(code: number | undefined | null): string {
  if (code === undefined || code === null || !Number.isFinite(code)) return 'Unknown';
  return SRNE_CHARGE_STATES[code] ?? `Stage ${code}`;
}

export function decodeFaultCode(code: number): PowMrFaultDefinition {
  const known = POWMR_FAULT_CODES[code];
  if (known) return known;
  return {
    code,
    name: `Fault_${String(code).padStart(2, '0')}`,
    affectsOutput: true,
    description: `Inverter reported fault code [${String(code).padStart(2, '0')}].`,
    remedy: 'Check the inverter LCD screen and PowMr/SRNE manual troubleshooting table.',
  };
}

/**
 * Extracts unique active (non-zero) fault codes from either raw register values
 * (0x0204–0x0207) or a serialized comma-separated string (`extra.faultCodes`).
 */
export function parseActiveFaultCodes(input: unknown): number[] {
  const out: number[] = [];
  const pushValid = (v: number) => {
    if (Number.isInteger(v) && v > 0 && v < 256 && !out.includes(v)) {
      out.push(v);
    }
  };
  if (Array.isArray(input)) {
    for (const item of input) pushValid(Number(item));
  } else if (typeof input === 'string' && input.trim()) {
    for (const part of input.split(/[,\s]+/)) {
      if (part) pushValid(Number(part));
    }
  } else if (typeof input === 'number') {
    pushValid(input);
  }
  return out;
}

export function formatFaultSummary(codes: number[]): string {
  if (codes.length === 0) return 'No Faults';
  return codes
    .map((c) => {
      const def = decodeFaultCode(c);
      return `[${String(c).padStart(2, '0')}] ${def.name}`;
    })
    .join(' · ');
}
