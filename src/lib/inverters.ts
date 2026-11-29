/**
 * Sunny Side Up — Multi-Inverter Protocol Registry & Model Profiles
 *
 * Single app + single ESP32 firmware architecture:
 *   - Protocols define wire framing (Modbus RTU, Voltronic PI30 QPIGS, VE.Direct, etc.)
 *   - Model profiles define electrical ratings, voltage class, tare loss, and capabilities
 */

export type ProtocolId =
  | 'powmr_srne'
  | 'voltronic_qpigs'
  | 'luxpower_eg4'
  | 'deye_solark'
  | 'growatt_modbus'
  | 'victron_vedirect'
  | 'generic_http';

export type ProtocolSupportStatus = 'supported' | 'beta';

export interface ProtocolDefinition {
  id: ProtocolId;
  name: string;
  shortName: string;
  transport: string;
  defaultBaud: number;
  status: ProtocolSupportStatus;
  esp32Supported: boolean;
  supportsRemoteWrite: boolean;
  description: string;
}

export interface InverterModelProfile {
  id: string;
  protocolId: ProtocolId;
  brand: string;
  model: string;
  displayName: string;
  ratedAcWatts: number;
  maxPvWatts: number;
  nominalVolts: 12 | 24 | 48;
  acNominalVolts: 120 | 230 | 240;
  phases: 1 | 2 | 3;
  defaultBatteryAh: number;
  idleTareWatts: number;
}

export const PROTOCOLS: ProtocolDefinition[] = [
  {
    id: 'powmr_srne',
    name: 'PowMr / SRNE / Sungoldpower (Modbus RTU)',
    shortName: 'PowMr / SRNE',
    transport: 'USB-CH340 / RS485 (9600 8N1)',
    defaultBaud: 9600,
    status: 'supported',
    esp32Supported: true,
    supportsRemoteWrite: true,
    description: 'SRNE-compatible Modbus RTU (0x0100 / 0x0210 / 0xE000 / 0xE200) with full telemetry and safe register writes.',
  },
  {
    id: 'voltronic_qpigs',
    name: 'Voltronic / Axpert / MPP Solar / EG4 3000EHV (PI30 QPIGS)',
    shortName: 'Voltronic / Axpert',
    transport: 'USB / RS232 (2400 8N1)',
    defaultBaud: 2400,
    status: 'supported',
    esp32Supported: true,
    supportsRemoteWrite: false,
    description: 'Voltronic PI30 ASCII command protocol (QPIGS / QPIWS) used by Axpert, MPP Solar, EG4 3000EHV, Rich Solar, and Sungoldpower.',
  },
  {
    id: 'victron_vedirect',
    name: 'Victron Energy (VE.Direct / SmartSolar)',
    shortName: 'Victron VE.Direct',
    transport: 'VE.Direct UART (19200 8N1) / Modbus-TCP',
    defaultBaud: 19200,
    status: 'beta',
    esp32Supported: false,
    supportsRemoteWrite: false,
    description: 'Victron VE.Direct text protocol parser for SmartSolar MPPT, SmartShunt, and MultiPlus systems.',
  },
  {
    id: 'luxpower_eg4',
    name: 'EG4 / LuxPower (Modbus RTU / TCP)',
    shortName: 'EG4 / LuxPower',
    transport: 'RS485 (19200 8N1) / Wi-Fi Dongle TCP',
    defaultBaud: 19200,
    status: 'beta',
    esp32Supported: false,
    supportsRemoteWrite: false,
    description: 'LuxPower/EG4 hybrid & off-grid inverter series (6000XP, 18kPV, FlexBOSS21).',
  },
  {
    id: 'deye_solark',
    name: 'Deye / Sol-Ark / SunSynk (Modbus RTU / TCP)',
    shortName: 'Deye / Sol-Ark',
    transport: 'RS485 (9600 8N1) / Solarman TCP',
    defaultBaud: 9600,
    status: 'beta',
    esp32Supported: false,
    supportsRemoteWrite: false,
    description: 'Deye/Sol-Ark/SunSynk residential split-phase and 3-phase hybrid inverters.',
  },
  {
    id: 'growatt_modbus',
    name: 'Growatt SPF / MIN / SPH (Modbus RTU)',
    shortName: 'Growatt',
    transport: 'USB / RS485 (9600 8N1)',
    defaultBaud: 9600,
    status: 'beta',
    esp32Supported: false,
    supportsRemoteWrite: false,
    description: 'Growatt Modbus RTU off-grid and hybrid inverter family.',
  },
  {
    id: 'generic_http',
    name: 'Generic / Custom JSON Push (HTTP API)',
    shortName: 'Generic HTTP',
    transport: 'HTTP POST /api/logs',
    defaultBaud: 115200,
    status: 'supported',
    esp32Supported: true,
    supportsRemoteWrite: false,
    description: 'Any DIY ESP32, Home Assistant automation, or custom script pushing normalized JSON telemetry.',
  },
];

export const INVERTER_MODELS: InverterModelProfile[] = [
  // PowMr / SRNE
  {
    id: 'powmr-lmv3k24v-h',
    protocolId: 'powmr_srne',
    brand: 'PowMr',
    model: 'LMV3K24V-H',
    displayName: 'PowMr LMV3K24V-H (24V 3000W Hybrid)',
    ratedAcWatts: 3000,
    maxPvWatts: 2600,
    nominalVolts: 24,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 28,
  },
  {
    id: 'powmr-hvm32-24v',
    protocolId: 'powmr_srne',
    brand: 'PowMr',
    model: 'POW-HVM3.2H-24V',
    displayName: 'PowMr POW-HVM3.2H-24V (24V 3200W)',
    ratedAcWatts: 3200,
    maxPvWatts: 3000,
    nominalVolts: 24,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 30,
  },
  {
    id: 'powmr-hvm55-48v',
    protocolId: 'powmr_srne',
    brand: 'PowMr',
    model: 'POW-HVM5.5K / 6.2K-48V',
    displayName: 'PowMr POW-HVM5.5K / 6.2K (48V 5500W)',
    ratedAcWatts: 5500,
    maxPvWatts: 6000,
    nominalVolts: 48,
    acNominalVolts: 230,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 45,
  },
  {
    id: 'srne-asf48100u200-h',
    protocolId: 'powmr_srne',
    brand: 'SRNE',
    model: 'ASF48100U200-H',
    displayName: 'SRNE ASF48100U200-H (48V 10kW Split-Phase)',
    ratedAcWatts: 10000,
    maxPvWatts: 11000,
    nominalVolts: 48,
    acNominalVolts: 240,
    phases: 2,
    defaultBatteryAh: 200,
    idleTareWatts: 75,
  },

  // Voltronic / Axpert / MPP Solar / EG4 3000EHV
  {
    id: 'eg4-3000ehv-48',
    protocolId: 'voltronic_qpigs',
    brand: 'EG4',
    model: '3000EHV-48',
    displayName: 'EG4 3000EHV-48 (48V 3000W)',
    ratedAcWatts: 3000,
    maxPvWatts: 5000,
    nominalVolts: 48,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 35,
  },
  {
    id: 'mpp-lv2424',
    protocolId: 'voltronic_qpigs',
    brand: 'MPP Solar',
    model: 'LV2424 / PIP-3024GK',
    displayName: 'MPP Solar LV2424 / PIP-3024GK (24V 2400-3000W)',
    ratedAcWatts: 2400,
    maxPvWatts: 2000,
    nominalVolts: 24,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 30,
  },
  {
    id: 'mpp-lv6548',
    protocolId: 'voltronic_qpigs',
    brand: 'MPP Solar',
    model: 'LV6548 / SP6548',
    displayName: 'MPP Solar LV6548 / Sungoldpower SP6548 (48V 6500W)',
    ratedAcWatts: 6500,
    maxPvWatts: 8000,
    nominalVolts: 48,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 200,
    idleTareWatts: 55,
  },
  {
    id: 'voltronic-axpert-max-8k',
    protocolId: 'voltronic_qpigs',
    brand: 'Voltronic',
    model: 'Axpert MAX 8K',
    displayName: 'Voltronic Axpert MAX / King 8kW (48V)',
    ratedAcWatts: 8000,
    maxPvWatts: 8000,
    nominalVolts: 48,
    acNominalVolts: 230,
    phases: 1,
    defaultBatteryAh: 200,
    idleTareWatts: 60,
  },

  // Victron
  {
    id: 'victron-multiplus-ii-3000',
    protocolId: 'victron_vedirect',
    brand: 'Victron',
    model: 'MultiPlus-II 48/3000 + SmartSolar',
    displayName: 'Victron MultiPlus-II 48/3000 + SmartSolar MPPT',
    ratedAcWatts: 2400,
    maxPvWatts: 3000,
    nominalVolts: 48,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 15,
  },
  {
    id: 'victron-smartsolar-mppt',
    protocolId: 'victron_vedirect',
    brand: 'Victron',
    model: 'SmartSolar MPPT (VE.Direct)',
    displayName: 'Victron SmartSolar MPPT Charge Controller',
    ratedAcWatts: 0,
    maxPvWatts: 2000,
    nominalVolts: 24,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 5,
  },

  // EG4 / LuxPower
  {
    id: 'eg4-6000xp',
    protocolId: 'luxpower_eg4',
    brand: 'EG4',
    model: '6000XP',
    displayName: 'EG4 6000XP (48V 6000W Split-Phase)',
    ratedAcWatts: 6000,
    maxPvWatts: 8000,
    nominalVolts: 48,
    acNominalVolts: 240,
    phases: 2,
    defaultBatteryAh: 200,
    idleTareWatts: 50,
  },
  {
    id: 'eg4-18kpv',
    protocolId: 'luxpower_eg4',
    brand: 'EG4',
    model: '18kPV',
    displayName: 'EG4 18kPV (48V 12kW Hybrid)',
    ratedAcWatts: 12000,
    maxPvWatts: 18000,
    nominalVolts: 48,
    acNominalVolts: 240,
    phases: 2,
    defaultBatteryAh: 280,
    idleTareWatts: 70,
  },

  // Deye / Sol-Ark
  {
    id: 'solark-12k',
    protocolId: 'deye_solark',
    brand: 'Sol-Ark',
    model: '12K-2P',
    displayName: 'Sol-Ark 12K / Deye SUN-12K (48V Hybrid)',
    ratedAcWatts: 9000,
    maxPvWatts: 15000,
    nominalVolts: 48,
    acNominalVolts: 240,
    phases: 2,
    defaultBatteryAh: 200,
    idleTareWatts: 60,
  },
  {
    id: 'solark-15k',
    protocolId: 'deye_solark',
    brand: 'Sol-Ark',
    model: '15K-2P',
    displayName: 'Sol-Ark 15K / Deye SUN-15K (48V Hybrid)',
    ratedAcWatts: 15000,
    maxPvWatts: 19500,
    nominalVolts: 48,
    acNominalVolts: 240,
    phases: 2,
    defaultBatteryAh: 300,
    idleTareWatts: 80,
  },

  // Growatt
  {
    id: 'growatt-spf-3000tl-lvm',
    protocolId: 'growatt_modbus',
    brand: 'Growatt',
    model: 'SPF 3000TL LVM',
    displayName: 'Growatt SPF 3000TL LVM (24V/48V 3000W)',
    ratedAcWatts: 3000,
    maxPvWatts: 4000,
    nominalVolts: 48,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 35,
  },
  {
    id: 'growatt-spf-5000es',
    protocolId: 'growatt_modbus',
    brand: 'Growatt',
    model: 'SPF 5000ES',
    displayName: 'Growatt SPF 5000ES (48V 5000W)',
    ratedAcWatts: 5000,
    maxPvWatts: 6000,
    nominalVolts: 48,
    acNominalVolts: 230,
    phases: 1,
    defaultBatteryAh: 200,
    idleTareWatts: 50,
  },

  // Generic HTTP
  {
    id: 'custom-inverter',
    protocolId: 'generic_http',
    brand: 'Custom',
    model: 'Generic HTTP',
    displayName: 'Custom Inverter / DIY HTTP Push',
    ratedAcWatts: 3000,
    maxPvWatts: 3000,
    nominalVolts: 24,
    acNominalVolts: 120,
    phases: 1,
    defaultBatteryAh: 100,
    idleTareWatts: 25,
  },
];

export const DEFAULT_PROTOCOL_ID: ProtocolId = 'powmr_srne';
export const DEFAULT_MODEL_ID = 'powmr-lmv3k24v-h';

export function getProtocolById(id?: string | null): ProtocolDefinition {
  return PROTOCOLS.find((p) => p.id === id) || PROTOCOLS[0];
}

export function getModelById(id?: string | null): InverterModelProfile {
  return INVERTER_MODELS.find((m) => m.id === id) || INVERTER_MODELS[0];
}

export function getModelsForProtocol(protocolId: ProtocolId): InverterModelProfile[] {
  return INVERTER_MODELS.filter((m) => m.protocolId === protocolId);
}
