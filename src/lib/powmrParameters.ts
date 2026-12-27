/**
 * PowMr POW-LVM3K-24V-H (SRNE HF-Series) Complete Parameter & Modbus Register Catalog
 *
 * Cross-references:
 *   - Official PowMr POW-LVM3K-24V-H User Manual (Settings [00]–[62], Battery Type Tables pp. 23–33)
 *   - SRNE Energy Storage Inverter Modbus RTU Protocol (V1.7–V1.96, 0xE000 / 0xE200 / 0xDF00 areas)
 *
 * Voltage scaling rule (SRNE Protocol §4):
 *   All battery voltage setpoints in 0xE005–0xE00E, 0xE01B, 0xE022 are stored normalized to a 12V
 *   reference bank at 0.1V/LSB:
 *     register_value = round((bank_volts / bank_multiplier) * 10)
 *   where bank_multiplier = 1 (12V), 2 (24V), or 4 (48V).
 *   Example: 28.4V on a 24V bank -> 28.4 / 2 = 14.2V -> 142 (0x008E).
 */

export type ParameterCategory =
  | 'switching'
  | 'ac_output'
  | 'charging'
  | 'battery_voltage'
  | 'equalization'
  | 'protection'
  | 'bms_comm'
  | 'system';

export interface ManualSettingOption {
  code: string;
  modbusValue?: number;
  label: string;
  isDefault?: boolean;
  description: string;
}

export interface ManualSettingEntry {
  /** LCD menu item number, e.g. '01', '04', '37', '62' (or 'MODBUS' for register-only items) */
  settingNo: string;
  /** Official manual name */
  name: string;
  /** Category for filtering in the Manual Tables tab */
  category: ParameterCategory;
  /** Modbus RTU holding register address (undefined if LCD/USB-only like [00] or [40]) */
  register?: number;
  /** Register scaling / unit summary */
  scaleNote?: string;
  /** Default shown in the POW-LVM3K-24V-H manual */
  manualDefault: string;
  /** Allowed range or option list summary */
  rangeSummary: string;
  /** Whether writing requires inverter standby mode or special care */
  standbyOnly?: boolean;
  /** Whether this is a one-shot action command (e.g. [21] Equalize Immediately) */
  oneShotAction?: boolean;
  /** Whether only active when BMS communication ([32]=BMS) is connected */
  bmsOnly?: boolean;
  /** Selectable options / value details verbatim from manual */
  options: ManualSettingOption[];
  /** Extra operational notes / interlock hints */
  notes?: string;
}

export interface InverterWriteItem {
  addr: number;
  value: number;
  settingNo: string;
  label: string;
  display: string;
  standbyOnly?: boolean;
  oneShotAction?: boolean;
  bmsOnly?: boolean;
}

export interface BatteryTypePresetRow {
  parameter: string;
  settingRef?: string;
  values: Record<string, string>;
}

/**
 * Full settings state for all PowMr POW-LVM3K-24V-H / SRNE Modbus parameters.
 */
export interface PowMrHardwareSettings {
  // ── Output, Switching & AC (Inverter & AC tab) ──
  outputSourcePriority: number;        // [01] 0xE204: 0=SOL, 1=UTI, 2=SBU
  acOutputFreqHz: number;              // [02] 0xE209: 50 | 60 (x0.01Hz)
  acInputRange: number;                // [03] 0xE20B: 0=APL, 1=UPS
  battToUtilityVolts: number;          // [04] 0xE01B: 20.0–26.0V (24V bank)
  utilityToBattVolts: number;          // [05] 0xE022: 24.0–30.0V (24V bank)
  chargerSourcePriority: number;       // [06] 0xE20F: 0=CSO, 1=CUB, 2=SNU, 3=OSO
  maxChargeAmps: number;               // [07] 0xE20A: Max total (PV+AC) charge A (0–80A, x0.1A)
  maxPvChargeAmps: number;             // 0xE001: Max PV-only charge A (0–80A, x0.1A)
  maxAcChargeAmps: number;             // [28] 0xE205: Max AC/mains charge A (0–40A / 60A, x0.1A)
  acOutputVolts: number;               // [38] 0xE208: 100/105/110/120V (x0.1V, standby only)
  powerSavingMode: boolean;            // [22] 0xE20C: 0=DIS, 1=ENA
  overloadAutoRestart: boolean;        // [23] 0xE20D: 0=DIS, 1=ENA
  overTempAutoRestart: boolean;        // [24] 0xE20E: 0=DIS, 1=ENA
  buzzerEnabled: boolean;              // [25] 0xE210: 0=DIS, 1=ENA
  sourceLossAlarm: boolean;            // [26] 0xE211: 0=DIS, 1=ENA
  overloadBypass: boolean;             // [27] 0xE212: 0=DIS, 1=ENA
  splitPhaseEnabled: boolean;          // [29] 0xE214: 0=DIS, 1=ENA
  rs485CommMode: number;               // [32] 0xE215: 0=SLA, 1=BMS (RS485), 2=CAN-BMS
  bmsProtocol: number;                 // [33] 0xE21B: BMS protocol index (PAC/RDA/AOG/OLT/HWD/DAQ/WOW/PYL/UOL)
  hybridOutputMode: number;            // [34] 0xE037: 0=DIS, 1=Lod (Hybrid PV+Utility)
  pvOutputPriority: number;            // 0xE039: 0=Charging Priority, 1=Load Priority

  // ── Battery Chemistry, Voltages, Equalization & BMS SOC (Battery tab) ──
  batteryTypeCode: number;             // [08] 0xE004: 0=USE, 1=SLd, 2=FLd, 3=GEL, 7=LF07, 8=LF08, 9=LF09, 10=N07, 11=N08...
  overVoltageDisconnect: number;       // 0xE005: Over-voltage disconnect (24V bank V)
  chargingLimitVolts: number;          // 0xE006: Charging limit voltage (24V bank V)
  equalizationVolts: number;           // [17] 0xE007: Equalizing charge voltage (24V bank V)
  boostChargeVolts: number;            // [09] 0xE008: Boost/Bulk charge voltage (24V bank V)
  floatChargeVolts: number;            // [11] 0xE009: Floating charge voltage (24V bank V)
  boostReconnectVolts: number;         // [37] 0xE00A: Battery fully charged recovery point (24V bank V)
  lowVoltageReconnect: number;         // [35] 0xE00B: Battery undervoltage recovery point (24V bank V)
  underVoltageWarning: number;         // [14] 0xE00C: Battery undervoltage alarm (24V bank V)
  lowVoltageDisconnect: number;        // [12] 0xE00D: Battery over-discharge voltage / delay off (24V bank V)
  dischargeLimitVolts: number;         // [15] 0xE00E: Battery discharge limit voltage / immediate off (24V bank V)
  overDischargeDelaySec: number;       // [13] 0xE010: Over-discharge delay time (5–55s)
  equalizationEnabled: boolean;        // [16] 0xE206: 0=DIS, 1=ENA
  equalizationMinutes: number;         // [18] 0xE011: Equalizing charge duration (0–900 min)
  boostMinutes: number;                // [10] 0xE012: Boost charge duration (5–900 min)
  equalizationIntervalDays: number;    // [20] 0xE013: Equalization interval (0–30 days)
  equalizationTimeoutMin: number;      // [19] 0xE023: Equalization timeout (5–900 min)
  equalizeImmediately: boolean;        // [21] 0xDF0D: One-shot immediate equalization trigger
  chargeHighTempC: number;             // 0xE015: Charge high-temp limit (°C, signed)
  chargeLowTempC: number;              // 0xE016: Charge low-temp limit (°C, signed)
  stopChargingAmps: number;            // [57] 0xE01C: Stop charging current (0–10A, x0.1A)
  dischargeAlarmSoc: number;           // [58] 0xE01E: Low SOC alarm (%, BMS)
  cutoffDischargeSoc: number;          // [59] 0xE00F: Discharge cutoff SOC (%, BMS)
  cutoffChargeSoc: number;             // [60] 0xE01D: Charge cutoff SOC (%, BMS)
  switchToMainsSoc: number;            // [61] 0xE01F: Switch to mains SOC in SBU (%, BMS)
  switchToInverterSoc: number;         // [62] 0xE020: Switch to inverter SOC in SBU (%, BMS)
}

export const DEFAULT_POWMR_HARDWARE_SETTINGS: PowMrHardwareSettings = {
  // Solar-friendly 24V LiFePO4 defaults (SBU + OSO so mains doesn't keep the battery full)
  outputSourcePriority: 2,             // [01] SBU
  acOutputFreqHz: 60,                  // [02] 60.0 Hz
  acInputRange: 1,                     // [03] UPS
  battToUtilityVolts: 24.8,            // [04] 24.8V (safe ~20% SoC floor for 24V LiFePO4)
  utilityToBattVolts: 26.8,            // [05] 26.8V (switch back to solar/battery once charged)
  chargerSourcePriority: 3,            // [06] OSO (Only Solar — prevents mains from starving solar)
  maxChargeAmps: 60,                   // [07] 60A
  maxPvChargeAmps: 60,                 // 0xE001 60A
  maxAcChargeAmps: 20,                 // [28] 20A (only used if [06] != OSO)
  acOutputVolts: 120,                  // [38] 120V
  powerSavingMode: false,              // [22] DIS
  overloadAutoRestart: true,           // [23] ENA
  overTempAutoRestart: true,           // [24] ENA
  buzzerEnabled: true,                 // [25] ENA
  sourceLossAlarm: false,              // [26] DIS
  overloadBypass: true,                // [27] ENA
  splitPhaseEnabled: false,            // [29] DIS
  rs485CommMode: 0,                    // [32] SLA (PC / telemetry host)
  bmsProtocol: 0,                      // [33] PAC
  hybridOutputMode: 0,                 // [34] DIS
  pvOutputPriority: 0,                 // 0xE039 Charging priority

  batteryTypeCode: 0,                  // [08] USE (User-defined so voltages apply)
  overVoltageDisconnect: 30.0,         // 0xE005
  chargingLimitVolts: 29.0,            // 0xE006
  equalizationVolts: 28.4,             // [17] 0xE007
  boostChargeVolts: 28.4,              // [09] 0xE008 (3.55V/cell for 8S LiFePO4)
  floatChargeVolts: 27.2,              // [11] 0xE009 (3.40V/cell for 8S LiFePO4)
  boostReconnectVolts: 26.6,           // [37] 0xE00A (resume bulk below 26.6V)
  lowVoltageReconnect: 26.0,           // [35] 0xE00B
  underVoltageWarning: 24.4,           // [14] 0xE00C
  lowVoltageDisconnect: 23.6,          // [12] 0xE00D
  dischargeLimitVolts: 22.8,           // [15] 0xE00E
  overDischargeDelaySec: 15,           // [13] 0xE010
  equalizationEnabled: false,          // [16] 0xE206 DIS for LiFePO4
  equalizationMinutes: 0,              // [18] 0xE011
  boostMinutes: 120,                   // [10] 0xE012
  equalizationIntervalDays: 0,         // [20] 0xE013
  equalizationTimeoutMin: 120,         // [19] 0xE023
  equalizeImmediately: false,          // [21] 0xDF0D
  chargeHighTempC: 55,                 // 0xE015
  chargeLowTempC: 0,                   // 0xE016 (0°C freeze protection for LiFePO4)
  stopChargingAmps: 2.0,               // [57] 0xE01C
  dischargeAlarmSoc: 15,               // [58] 0xE01E
  cutoffDischargeSoc: 10,              // [59] 0xE00F
  cutoffChargeSoc: 100,                // [60] 0xE01D
  switchToMainsSoc: 20,                // [61] 0xE01F
  switchToInverterSoc: 80,             // [62] 0xE020
};

/**
 * Battery Type option table for Setting [08] (Register 0xE004)
 */
export const BATTERY_TYPE_OPTIONS: Array<{ value: number; code: string; label: string }> = [
  { value: 0, code: 'USE', label: '0 — USE (User-Defined — all voltages adjustable)' },
  { value: 1, code: 'SLd', label: '1 — SLd (Sealed Lead-Acid: 28.8V boost / 27.6V float)' },
  { value: 2, code: 'FLd', label: '2 — FLd (Flooded/Vented Lead-Acid: 29.2V boost / 27.6V float)' },
  { value: 3, code: 'GEL', label: '3 — GEL (Gel Lead-Acid, factory default: 28.4V / 27.6V)' },
  { value: 7, code: 'LF07', label: '7 — LF07 (7S LiFePO4: 24.6–24.8V)' },
  { value: 8, code: 'LF08', label: '8 — LF08 (8S LiFePO4 24V: 28.4V)' },
  { value: 9, code: 'LF09', label: '9 — LF09 (9S LiFePO4: 31.6–31.8V)' },
  { value: 10, code: 'N07', label: '10 — N07 / NCA (7S Ternary Lithium: 28.8V)' },
  { value: 11, code: 'N08', label: '11 — N08 (8S Ternary Lithium: 31.6V)' },
  { value: 4, code: 'LF14', label: '4 — LF14 (14S LiFePO4, 48V models)' },
  { value: 5, code: 'LF15', label: '5 — LF15 (15S LiFePO4, 48V models)' },
  { value: 6, code: 'LF16', label: '6 — LF16 (16S LiFePO4, 48V models)' },
  { value: 12, code: 'N13', label: '12 — N13 (13S Ternary Lithium, 48V models)' },
  { value: 13, code: 'N14', label: '13 — N14 (14S Ternary Lithium, 48V models)' },
];

/**
 * BMS Protocol options for Setting [33] (Register 0xE21B)
 */
export const BMS_PROTOCOL_OPTIONS: Array<{ value: number; code: string; label: string }> = [
  { value: 0, code: 'PAC', label: 'PAC — PACE BMS' },
  { value: 1, code: 'RDA', label: 'RDA — Ritar BMS' },
  { value: 2, code: 'AOG', label: 'AOG — ALLGRAND BATTERY' },
  { value: 3, code: 'OLT', label: 'OLT — OLITER' },
  { value: 4, code: 'HWD', label: 'HWD — SUNWODA' },
  { value: 5, code: 'DAQ', label: 'DAQ — DAKING' },
  { value: 6, code: 'WOW', label: 'WOW — SRNE' },
  { value: 7, code: 'PYL', label: 'PYL — PYLONTECH' },
  { value: 8, code: 'UOL', label: 'UOL — WEILAN' },
];

export interface SolarModePreset {
  id: string;
  name: string;
  badge: string;
  summary: string;
  patch: Partial<PowMrHardwareSettings>;
}

/**
 * One-click presets specifically addressing solar utilization & mains switchover behavior.
 */
export const SOLAR_MODE_PRESETS: SolarModePreset[] = [
  {
    id: 'solar-only-lifepo4-24v',
    name: 'Max Solar — LiFePO4 24V (SBU + OSO)',
    badge: 'RECOMMENDED FOR SOLAR',
    summary:
      'Runs loads on Solar+Battery ([01]=SBU), disables AC grid charging ([06]=OSO) so the battery is never topped up by mains overnight, falls back to mains at 24.8V ([04]), and returns to solar/battery at 26.8V ([05]).',
    patch: {
      outputSourcePriority: 2, // [01] SBU
      chargerSourcePriority: 3, // [06] OSO (Only Solar)
      battToUtilityVolts: 24.8, // [04]
      utilityToBattVolts: 26.8, // [05]
      hybridOutputMode: 0, // [34] DIS
      batteryTypeCode: 0, // [08] USE
      boostChargeVolts: 28.4, // [09]
      floatChargeVolts: 27.2, // [11]
      boostReconnectVolts: 26.6, // [37]
      lowVoltageReconnect: 26.0, // [35]
      underVoltageWarning: 24.4, // [14]
      lowVoltageDisconnect: 23.6, // [12]
      dischargeLimitVolts: 22.8, // [15]
      equalizationEnabled: false, // [16] DIS
      equalizationMinutes: 0, // [18]
    },
  },
  {
    id: 'solar-priority-grid-night',
    name: 'Solar Priority + Low-Rate Grid Backup (SBU + CSO)',
    badge: 'HYBRID BACKUP',
    summary:
      'Uses Solar+Battery first ([01]=SBU), charges from PV whenever sun is present ([06]=CSO), and limits AC night backup charging to 10A ([28]) so PV still gets work to do in the morning.',
    patch: {
      outputSourcePriority: 2, // [01] SBU
      chargerSourcePriority: 0, // [06] CSO (PV Priority)
      battToUtilityVolts: 24.6, // [04]
      utilityToBattVolts: 26.8, // [05]
      maxAcChargeAmps: 10, // [28] 10A trickle
      hybridOutputMode: 0, // [34] DIS
    },
  },
  {
    id: 'sol-daytime-grid-night',
    name: 'Daytime Solar / Night Grid (SOL + OSO)',
    badge: 'LOW BATTERY WEAR',
    summary:
      'Uses PV during daylight ([01]=SOL), automatically switches to mains at sunset to save battery cycles, and charges strictly from solar ([06]=OSO).',
    patch: {
      outputSourcePriority: 0, // [01] SOL
      chargerSourcePriority: 3, // [06] OSO
      battToUtilityVolts: 25.0, // [04]
      utilityToBattVolts: 26.8, // [05]
      hybridOutputMode: 0, // [34] DIS
    },
  },
  {
    id: 'ups-hybrid-load',
    name: 'UPS Mains Bypass + Solar Load Assist (UTI + OSO + [34]=Lod)',
    badge: 'UPS MODE',
    summary:
      'Keeps loads on Utility ([01]=UTI) for zero transfer glitches, enables [34]=Lod hybrid output so PV charges the battery first and feeds surplus PV into the AC load without exporting to the grid, with [06]=OSO.',
    patch: {
      outputSourcePriority: 1, // [01] UTI
      chargerSourcePriority: 3, // [06] OSO
      hybridOutputMode: 1, // [34] Lod
    },
  },
];

/**
 * Complete Official PowMr POW-LVM3K-24V-H User/Service Manual Setting Table (Items [00]–[62])
 * Source: POW-LVM3K-24V-H User Manual pp. 23–31 + SRNE Modbus Protocol v1.7–v1.96
 */
export const POWMR_MANUAL_SETTINGS: ManualSettingEntry[] = [
  {
    settingNo: '00',
    name: 'Exit setting menu',
    category: 'system',
    manualDefault: 'ESC',
    rangeSummary: 'ESC (LCD panel only)',
    options: [
      { code: '[00] ESC', label: 'Exit setup menu', isDefault: true, description: 'Exit the inverter LCD parameter setup menu.' },
    ],
    notes: 'Front-panel LCD menu navigation item only (no Modbus register).',
  },
  {
    settingNo: '01',
    name: 'Output source priority',
    category: 'switching',
    register: 0xe204,
    scaleNote: 'enum (0, 1, 2)',
    manualDefault: 'UTI',
    rangeSummary: 'SOL (0) / UTI (1) / SBU (2)',
    options: [
      {
        code: '[01] SOL',
        modbusValue: 0,
        label: 'PV Priority Mode',
        description:
          'PV priority mode: powers loads from PV/battery while solar is present; switches to Mains when PV fails (night/heavy clouds) or battery drops below parameter [04].',
      },
      {
        code: '[01] UTI',
        modbusValue: 1,
        label: 'Mains Priority Mode (Factory Default)',
        isDefault: true,
        description:
          'Mains priority mode: runs on Utility bypass continuously, switching to inverter/battery only when Mains fails. Note: Unless [34]=Lod is enabled, PV will NOT power loads in UTI mode!',
      },
      {
        code: '[01] SBU',
        modbusValue: 2,
        label: 'Inverter Priority Mode (Solar → Battery → Utility)',
        description:
          'Inverter priority mode: powers loads from Solar and Battery, switching to Mains only when battery voltage drops below [04] (or SOC < [61] with BMS), and returning to battery once voltage exceeds [05] (or SOC ≥ [62]). Best for maximizing solar self-consumption.',
      },
    ],
    notes: 'Key setting #1 for solar utilization. Factory default UTI keeps the inverter in mains bypass.',
  },
  {
    settingNo: '02',
    name: 'Output Frequency',
    category: 'ac_output',
    register: 0xe209,
    scaleNote: '0.01 Hz (5000 = 50.0 Hz, 6000 = 60.0 Hz)',
    manualDefault: '60.0 Hz (120V) / 50.0 Hz (230V)',
    rangeSummary: '50.0 Hz / 60.0 Hz',
    options: [
      { code: '[02] 50.0', modbusValue: 5000, label: '50.0 Hz', description: '50 Hz inverter output when off-grid (auto-adapts to mains frequency during bypass).' },
      { code: '[02] 60.0', modbusValue: 6000, label: '60.0 Hz (120V Default)', isDefault: true, description: '60 Hz inverter output for North American 120V models (auto-adapts during bypass).' },
    ],
  },
  {
    settingNo: '03',
    name: 'AC Input Voltage Range',
    category: 'ac_output',
    register: 0xe20b,
    scaleNote: 'enum (0=APL, 1=UPS)',
    manualDefault: 'UPS',
    rangeSummary: 'APL (0) / UPS (1)',
    options: [
      { code: '[03] APL', modbusValue: 0, label: 'Appliance Wide Range', description: 'Wide AC input window (90–140 Vac on 120V units). Tolerates generator or weak-grid voltage swings; ~20 ms transfer.' },
      { code: '[03] UPS', modbusValue: 1, label: 'UPS Tight Range (Default)', isDefault: true, description: 'Narrow AC input window (90–140 Vac on 120V units, tighter transfer thresholds, ~10 ms transfer for computers/electronics).' },
    ],
  },
  {
    settingNo: '04',
    name: 'Battery Power to Utility Setpoint',
    category: 'switching',
    register: 0xe01b,
    scaleNote: '12V-normalized × 0.1V (24V bank ÷ 2 × 10)',
    manualDefault: '21.8V (24V)',
    rangeSummary: '20.0V–26.0V (24V bank)',
    options: [
      {
        code: '[04] 21.8V',
        label: 'Default (24V bank)',
        isDefault: true,
        description:
          'When [01]=SOL or SBU, if battery voltage falls below this setpoint, AC output transfers from inverter/battery to Mains bypass. Cannot exceed [14] on some firmwares (or must sit in the interlock chain below [05]). For 24V LiFePO4, 24.6V–25.2V (~15–25% SoC) is recommended.',
      },
    ],
    notes: 'Interlock: [15] < [12] < [04] < [35] < [37] < [05] ≤ [11] ≤ [09].',
  },
  {
    settingNo: '05',
    name: 'Utility to Battery Power Setpoint',
    category: 'switching',
    register: 0xe022,
    scaleNote: '12V-normalized × 0.1V (24V bank ÷ 2 × 10)',
    manualDefault: '28.8V (24V)',
    rangeSummary: '24.0V–30.0V (24V bank)',
    options: [
      {
        code: '[05] 28.8V',
        label: 'Default (24V bank)',
        isDefault: true,
        description:
          'When [01]=SOL or SBU and running on Mains bypass, once battery voltage rises above this setpoint, AC output switches back from Mains to Inverter/Battery. Cannot be lower than [04] or [35].',
      },
    ],
    notes:
      'CRITICAL FOR SOLAR: The 28.8V default is higher than typical 24V LiFePO4 boost/float voltages (27.0–28.4V), which traps the inverter in Mains Bypass forever! Lower to ~26.8V–27.2V for 24V LiFePO4.',
  },
  {
    settingNo: '06',
    name: 'Charger source priority',
    category: 'charging',
    register: 0xe20f,
    scaleNote: 'enum (0=CSO, 1=CUB, 2=SNU, 3=OSO)',
    manualDefault: 'SNU',
    rangeSummary: 'CSO (0) / CUB (1) / SNU (2) / OSO (3)',
    options: [
      {
        code: '[06] CSO',
        modbusValue: 0,
        label: 'PV Priority Charging',
        description:
          'Solar charges battery preferentially; Mains charging starts only when PV fails (including at night, which can still fill the battery from grid before sunrise!).',
      },
      {
        code: '[06] CUB',
        modbusValue: 1,
        label: 'Mains Priority Charging',
        description:
          'Mains supply charges battery preferentially; PV charging is ONLY activated when Mains fails. Never use this if you want solar charging while grid is connected!',
      },
      {
        code: '[06] SNU',
        modbusValue: 2,
        label: 'PV + Mains Hybrid Charging (Default)',
        isDefault: true,
        description:
          'PV MPPT charges with priority and Mains supplements whenever PV is insufficient (including overnight). Note: PV + Mains simultaneous charging only happens during Mains bypass; while inverting, only PV charges.',
      },
      {
        code: '[06] OSO',
        modbusValue: 3,
        label: 'Only Solar (PV Only)',
        description:
          'ONLY PV solar panels charge the battery — Mains battery charging is completely disabled. Recommended so grid power never tops up the battery overnight and starves daytime solar.',
      },
    ],
    notes: 'Key setting #2 for solar utilization. Use OSO to stop mains from keeping the battery full.',
  },
  {
    settingNo: '07',
    name: 'Max charger current (PV + AC)',
    category: 'charging',
    register: 0xe20a,
    scaleNote: '0.1 A (600 = 60.0 A)',
    manualDefault: '60A',
    rangeSummary: '0–80A (combined PV + AC)',
    options: [
      { code: '[07] 60A', label: '60A Default', isDefault: true, description: 'Maximum combined battery charging current from PV MPPT + AC utility charger. Range: 0–80A.' },
    ],
    notes: 'Separate PV-only current cap is also available via Modbus register 0xE001 (PvChgCurrSet).',
  },
  {
    settingNo: '08',
    name: 'Battery Type',
    category: 'battery_voltage',
    register: 0xe004,
    scaleNote: 'enum (0–13)',
    manualDefault: 'GEL (3)',
    rangeSummary: 'USE / SLd / FLd / GEL / LF07 / LF08 / LF09 / NCA (N07/N08)',
    options: [
      { code: '[08] USE', modbusValue: 0, label: 'User-defined', description: 'All battery charge, float, cutoff, and recovery parameters can be freely customized.' },
      { code: '[08] SLd', modbusValue: 1, label: 'Sealed Lead-Acid', description: 'Boost/CV: 28.8V, Float: 27.6V, Equalize: 29.2V.' },
      { code: '[08] FLd', modbusValue: 2, label: 'Vented / Flooded Lead-Acid', description: 'Boost/CV: 29.2V, Float: 27.6V, Equalize: 29.6V.' },
      { code: '[08] GEL', modbusValue: 3, label: 'Colloidal / Gel Lead-Acid (Default)', isDefault: true, description: 'Boost/CV: 28.4V, Float: 27.6V, No equalization.' },
      { code: '[08] LF07', modbusValue: 7, label: 'LiFePO4 7-Series (7S)', description: 'Default constant-voltage charge 24.6–24.8V (adjustable).' },
      { code: '[08] LF08', modbusValue: 8, label: 'LiFePO4 8-Series (8S, 24V)', description: 'Default constant-voltage charge 28.4V (adjustable).' },
      { code: '[08] LF09', modbusValue: 9, label: 'LiFePO4 9-Series (9S)', description: 'Default constant-voltage charge 31.6–31.8V (adjustable).' },
      { code: '[08] NCA (N07/N08)', modbusValue: 10, label: 'Ternary Lithium (NMC/NCA)', description: 'Default CV 28.4–28.8V (N07) or 31.6V (N08), adjustable.' },
    ],
    notes: 'Set to USE (0) if you want full control over Float [11] and all custom voltage thresholds.',
  },
  {
    settingNo: '09',
    name: 'Battery boost charge voltage',
    category: 'battery_voltage',
    register: 0xe008,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '28.8V',
    rangeSummary: '24.0V–29.2V (step 0.2V; USE/Lithium)',
    options: [
      { code: '[09] 28.8V', label: '28.8V Default', isDefault: true, description: 'Bulk / absorption constant-voltage charging target. Valid for User-defined and Lithium battery types.' },
    ],
  },
  {
    settingNo: '10',
    name: 'Battery boost charge time',
    category: 'battery_voltage',
    register: 0xe012,
    scaleNote: 'minutes (1 min/LSB)',
    manualDefault: '120 min',
    rangeSummary: '5–900 min (step 5 min)',
    options: [
      { code: '[10] 120', label: '120 min Default', isDefault: true, description: 'Maximum absorption time held at boost voltage [09] before dropping to float [11] (or stopping charge for Lithium). Valid for USE and Lithium.' },
    ],
  },
  {
    settingNo: '11',
    name: 'Battery floating charge voltage',
    category: 'battery_voltage',
    register: 0xe009,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '27.6V',
    rangeSummary: '24.0V–29.2V (step 0.2V; USE)',
    options: [
      { code: '[11] 27.6V', label: '27.6V Default', isDefault: true, description: 'Float maintenance voltage held after boost/absorption finishes. Valid when battery type is User-defined (USE). Recommended ~27.0V–27.2V for 24V LiFePO4.' },
    ],
  },
  {
    settingNo: '12',
    name: 'Battery over-discharge voltage (delay off)',
    category: 'battery_voltage',
    register: 0xe00d,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '21.0V',
    rangeSummary: '20.0V–24.0V (step 0.2V; USE/Lithium)',
    options: [
      { code: '[12] 21.0V', label: '21.0V Default', isDefault: true, description: 'Low-voltage disconnect threshold (Fault 04): if battery voltage drops below [12] for duration [13], inverter AC output shuts off. Valid for USE and Lithium.' },
    ],
  },
  {
    settingNo: '13',
    name: 'Battery over-discharge delay time',
    category: 'battery_voltage',
    register: 0xe010,
    scaleNote: 'seconds (1 s/LSB)',
    manualDefault: '5s',
    rangeSummary: '5–55s (step 5s; USE/Lithium)',
    options: [
      { code: '[13] 5S', label: '5s Default', isDefault: true, description: 'Grace delay before turning off inverter output after battery voltage falls below [12] (prevents nuisance trips on motor/compressor surge). Valid for USE and Lithium.' },
    ],
  },
  {
    settingNo: '14',
    name: 'Battery under-voltage alarm',
    category: 'battery_voltage',
    register: 0xe00c,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '22.0V',
    rangeSummary: '20.0V–26.0V (step 0.2V; USE/Lithium)',
    options: [
      { code: '[14] 22.0V', label: '22.0V Default', isDefault: true, description: 'Low-voltage warning point (Fault/Alarm 01): sounds alarm without turning off output. Recovers automatically at [14] + 0.4V.' },
    ],
  },
  {
    settingNo: '15',
    name: 'Battery discharge limit voltage',
    category: 'battery_voltage',
    register: 0xe00e,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '20.0V',
    rangeSummary: '20.0V–26.0V (step 0.2V; USE/Lithium)',
    options: [
      { code: '[15] 20.0V', label: '20.0V Default', isDefault: true, description: 'Hard immediate shutdown floor: if battery voltage falls below [15], inverter output turns off immediately with no delay.' },
    ],
  },
  {
    settingNo: '16',
    name: 'Battery equalization enable',
    category: 'equalization',
    register: 0xe206,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[16] DIS', modbusValue: 0, label: 'Disabled', description: 'Equalizing charge disabled. ALWAYS disable for LiFePO4 / Lithium batteries!' },
      { code: '[16] ENA', modbusValue: 1, label: 'Enabled (Default)', isDefault: true, description: 'Equalizing charge enabled (only applies to Flooded FLd and Sealed SLd lead-acid batteries).' },
    ],
  },
  {
    settingNo: '17',
    name: 'Battery equalization voltage',
    category: 'equalization',
    register: 0xe007,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '29.2V',
    rangeSummary: '24.0V–29.2V (step 0.2V; FLd/SLd)',
    options: [
      { code: '[17] 29.2V', label: '29.2V Default', isDefault: true, description: 'Target voltage during lead-acid equalization cycle. Valid for Flooded and Sealed lead-acid batteries.' },
    ],
  },
  {
    settingNo: '18',
    name: 'Battery equalized time',
    category: 'equalization',
    register: 0xe011,
    scaleNote: 'minutes (1 min/LSB)',
    manualDefault: '120 min',
    rangeSummary: '5–900 min (step 5 min; 0 = off)',
    options: [
      { code: '[18] 120', label: '120 min Default', isDefault: true, description: 'Duration to hold equalization voltage [17]. Valid for Flooded and Sealed lead-acid batteries.' },
    ],
  },
  {
    settingNo: '19',
    name: 'Battery equalized time out',
    category: 'equalization',
    register: 0xe023,
    scaleNote: 'minutes (1 min/LSB)',
    manualDefault: '120 min',
    rangeSummary: '5–900 min (step 5 min)',
    options: [
      { code: '[19] 120', label: '120 min Default', isDefault: true, description: 'Equalization timeout / delay limit if battery fails to reach [17] during equalization. Valid for Flooded and Sealed lead-acid.' },
    ],
  },
  {
    settingNo: '20',
    name: 'Battery equalization interval',
    category: 'equalization',
    register: 0xe013,
    scaleNote: 'days (1 day/LSB)',
    manualDefault: '30 days',
    rangeSummary: '0–30 days (step 1 day)',
    options: [
      { code: '[20] 30', label: '30 days Default', isDefault: true, description: 'Days between automatic lead-acid equalization cycles. Valid for Flooded and Sealed lead-acid.' },
    ],
  },
  {
    settingNo: '21',
    name: 'Battery equalization immediately',
    category: 'equalization',
    register: 0xdf0d,
    scaleNote: 'bool command (0=DIS, 1=ENA)',
    manualDefault: 'DIS / ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    oneShotAction: true,
    options: [
      { code: '[21] DIS', modbusValue: 0, label: 'Stop Immediately', description: 'Stop equalizing charge immediately.' },
      { code: '[21] ENA', modbusValue: 1, label: 'Start Immediately', description: 'Start an equalization cycle immediately (lead-acid only; do not trigger on LiFePO4).' },
    ],
  },
  {
    settingNo: '22',
    name: 'Power saving mode',
    category: 'protection',
    register: 0xe20c,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'DIS',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[22] DIS', modbusValue: 0, label: 'Disabled (Default)', isDefault: true, description: 'Inverter AC output remains continuously energized even at zero load.' },
      { code: '[22] ENA', modbusValue: 1, label: 'Enabled (ECO / Search Mode)', description: 'If AC load is null or < 50W, inverter output turns off after a delay to save idle power, automatically restarting when load > 50W.' },
    ],
  },
  {
    settingNo: '23',
    name: 'Restart when overload',
    category: 'protection',
    register: 0xe20d,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[23] DIS', modbusValue: 0, label: 'Disabled', description: 'Stay shut down after an overload fault until manually reset.' },
      { code: '[23] ENA', modbusValue: 1, label: 'Enabled (Default)', isDefault: true, description: 'Auto-restart 3 minutes after an overload shutdown (locks out after 5 cumulative overload trips).' },
    ],
  },
  {
    settingNo: '24',
    name: 'Restart when over temperature',
    category: 'protection',
    register: 0xe20e,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[24] DIS', modbusValue: 0, label: 'Disabled', description: 'Stay shut down after an over-temperature trip.' },
      { code: '[24] ENA', modbusValue: 1, label: 'Enabled (Default)', isDefault: true, description: 'Automatically resume AC output once internal heatsink cools down.' },
    ],
  },
  {
    settingNo: '25',
    name: 'Alarm enable',
    category: 'protection',
    register: 0xe210,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[25] DIS', modbusValue: 0, label: 'Muted / Disabled', description: 'Audible buzzer alarm is muted.' },
      { code: '[25] ENA', modbusValue: 1, label: 'Enabled (Default)', isDefault: true, description: 'Audible buzzer alarm is active for warnings and faults.' },
    ],
  },
  {
    settingNo: '26',
    name: 'Beeps while primary source is interrupted',
    category: 'protection',
    register: 0xe211,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[26] DIS', modbusValue: 0, label: 'Disabled', description: 'Do not beep when main input source status changes (e.g., grid/PV drop).' },
      { code: '[26] ENA', modbusValue: 1, label: 'Enabled (Default)', isDefault: true, description: 'Emit an audible beep whenever the primary input source changes or interrupts.' },
    ],
  },
  {
    settingNo: '27',
    name: 'Bypass output when overload',
    category: 'protection',
    register: 0xe212,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'ENA',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[27] DIS', modbusValue: 0, label: 'Disabled', description: 'Do not transfer loads to Mains if inverter mode overloads.' },
      { code: '[27] ENA', modbusValue: 1, label: 'Enabled (Default)', isDefault: true, description: 'Automatically transfer AC loads to Mains bypass if the inverter overloads while on battery.' },
    ],
  },
  {
    settingNo: '28',
    name: 'Max AC charger current',
    category: 'charging',
    register: 0xe205,
    scaleNote: '0.1 A (400 = 40.0 A)',
    manualDefault: '40A',
    rangeSummary: '0–40A (up to 60A on higher models)',
    options: [
      { code: '[28] 40A', label: '40A Default', isDefault: true, description: 'Maximum battery charging current drawn from Mains/Generator AC input. Range: 0–40A on POW-LVM3K-24V-H.' },
    ],
  },
  {
    settingNo: '29',
    name: 'Split Phase',
    category: 'ac_output',
    register: 0xe214,
    scaleNote: 'bool (0=DIS, 1=ENA)',
    manualDefault: 'DIS',
    rangeSummary: 'DIS (0) / ENA (1)',
    options: [
      { code: '[29] DIS', modbusValue: 0, label: 'Disabled (Default)', isDefault: true, description: 'Supply for industrial frequency split-phase transformer disabled (standard single-phase 120V).' },
      { code: '[29] ENA', modbusValue: 1, label: 'Enabled', description: 'Enable supply for external industrial-frequency split-phase transformer.' },
    ],
  },
  {
    settingNo: '32',
    name: 'RS485-2 communication',
    category: 'bms_comm',
    register: 0xe215,
    scaleNote: 'enum (0=SLA, 1=RS485-BMS, 2=CAN-BMS)',
    manualDefault: 'SLA',
    rangeSummary: 'SLA (0) / BMS (1) / CAN-BMS (2)',
    options: [
      { code: '[32] SLA', modbusValue: 0, label: 'PC / Host Monitoring (Default)', isDefault: true, description: 'RS485-2 port used for PC, ESP32 bridge, or Wi-Fi telemetry monitoring.' },
      { code: '[32] BMS', modbusValue: 1, label: 'Lithium BMS (RS485)', description: 'RS485-2 port dedicated to closed-loop Lithium battery BMS communication (enables [33] and [58]–[62]).' },
      { code: '[32] CAN', modbusValue: 2, label: 'Lithium BMS (CAN, newer FW)', description: 'Closed-loop CAN-bus BMS communication on supported firmware revisions.' },
    ],
  },
  {
    settingNo: '33',
    name: 'Battery BMS communication protocol',
    category: 'bms_comm',
    register: 0xe21b,
    scaleNote: 'enum (0–8)',
    manualDefault: 'PAC / PYL',
    rangeSummary: 'PAC, RDA, AOG, OLT, HWD, DAQ, WOW, PYL, UOL',
    bmsOnly: true,
    options: [
      { code: 'PAC', modbusValue: 0, label: 'PACE', description: 'PACE BMS protocol' },
      { code: 'RDA', modbusValue: 1, label: 'Ritar', description: 'Ritar BMS protocol' },
      { code: 'AOG', modbusValue: 2, label: 'ALLGRAND', description: 'ALLGRAND BATTERY protocol' },
      { code: 'OLT', modbusValue: 3, label: 'OLITER', description: 'OLITER BMS protocol' },
      { code: 'HWD', modbusValue: 4, label: 'SUNWODA', description: 'SUNWODA BMS protocol' },
      { code: 'DAQ', modbusValue: 5, label: 'DAKING', description: 'DAKING BMS protocol' },
      { code: 'WOW', modbusValue: 6, label: 'SRNE', description: 'SRNE native BMS protocol' },
      { code: 'PYL', modbusValue: 7, label: 'PYLONTECH', isDefault: true, description: 'PYLONTECH BMS protocol' },
      { code: 'UOL', modbusValue: 8, label: 'WEILAN', description: 'WEILAN BMS protocol' },
    ],
    notes: 'Only active when [32]=BMS. Match your battery manufacturer protocol.',
  },
  {
    settingNo: '34',
    name: 'Hybrid output function',
    category: 'switching',
    register: 0xe037,
    scaleNote: 'enum (0=DIS, 1=Lod)',
    manualDefault: 'DIS',
    rangeSummary: 'DIS (0) / Lod (1)',
    options: [
      { code: '[34] DIS', modbusValue: 0, label: 'Disabled (Default)', isDefault: true, description: 'Hybrid PV+Utility load-sharing disabled.' },
      {
        code: '[34] Lod',
        modbusValue: 1,
        label: 'Hybrid Load Assist (No Grid Export)',
        description:
          'In UTI mode, PV first charges the battery; remaining PV power directly assists the AC load alongside Utility without feeding power back to the grid.',
      },
    ],
    notes: 'Useful if you want UTI mode to still harvest solar for loads after the battery is charged.',
  },
  {
    settingNo: '35',
    name: 'Battery undervoltage recovery point',
    category: 'battery_voltage',
    register: 0xe00b,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '26.0V',
    rangeSummary: '20.0V–30.0V (adjustable)',
    options: [
      { code: '[35] 26.0V', label: '26.0V Default', isDefault: true, description: 'After a Fault 04 low-voltage disconnect ([12]), battery voltage must recover above [35] before the inverter restarts AC output.' },
    ],
  },
  {
    settingNo: '37',
    name: 'Battery fully charged recovery point',
    category: 'battery_voltage',
    register: 0xe00a,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '26.0V (Lead) / 26.8V (LF08)',
    rangeSummary: '20.0V–30.0V (adjustable)',
    options: [
      {
        code: '[37] 26.0V',
        label: '26.0V Default (Lead) / 26.8V (LF08)',
        isDefault: true,
        description:
          'After the battery finishes a full boost charge cycle, battery voltage must drop below [37] before the charger initiates a new bulk/boost recharge cycle.',
      },
    ],
    notes: 'If set too low (e.g. 25.0V on 24V LiFePO4), the charger stops after bulk and waits a long time before restarting solar recharge!',
  },
  {
    settingNo: '38',
    name: 'AC output voltage setting',
    category: 'ac_output',
    register: 0xe208,
    scaleNote: '0.1 V (1200 = 120.0 V)',
    manualDefault: '120Vac',
    rangeSummary: '100V / 105V / 110V / 120Vac (Standby mode only)',
    standbyOnly: true,
    options: [
      { code: '[38] 100Vac', modbusValue: 1000, label: '100 Vac', description: 'Derated power = Rated × (100/120).' },
      { code: '[38] 105Vac', modbusValue: 1050, label: '105 Vac', description: 'Derated power = Rated × (105/120).' },
      { code: '[38] 110Vac', modbusValue: 1100, label: '110 Vac', description: 'Derated power = Rated × (110/120).' },
      { code: '[38] 120Vac', modbusValue: 1200, label: '120 Vac (Default)', isDefault: true, description: 'Full rated output power (3000W). Can ONLY be changed when inverter is in Standby mode.' },
    ],
    notes: 'Standby-only: inverter rejects Modbus writes to 0xE208 (error 0x08) while AC output is running.',
  },
  {
    settingNo: '40',
    name: 'Select upgrade target',
    category: 'system',
    manualDefault: 'NUL',
    rangeSummary: 'NUL / STN / DSP (USB disk only)',
    options: [
      { code: '[40] NUL', label: 'No action (Default)', isDefault: true, description: 'Normal operation; no firmware upgrade triggered.' },
      { code: '[40] STN', label: 'Communication board upgrade', description: 'Flash comm board firmware from root directory of inserted USB flash drive.' },
      { code: '[40] DSP', label: 'Inverter DSP upgrade', description: 'Flash main inverter DSP firmware from root directory of inserted USB flash drive.' },
    ],
    notes: 'Front-panel LCD + USB flash drive service item only (intentionally excluded from Modbus writes).',
  },
  {
    settingNo: '57',
    name: 'Stop charging current',
    category: 'charging',
    register: 0xe01c,
    scaleNote: '0.1 A (20 = 2.0 A)',
    manualDefault: '2A',
    rangeSummary: '0.0–10.0A (Lithium / CV termination)',
    options: [
      { code: '[57] 2A', label: '2.0A Default', isDefault: true, description: 'During constant-voltage absorption, charging terminates once tail current drops below this threshold (Lithium batteries).' },
    ],
  },
  {
    settingNo: '58',
    name: 'Discharge alarm SOC setting',
    category: 'bms_comm',
    register: 0xe01e,
    scaleNote: '% (0–100)',
    manualDefault: '15%',
    rangeSummary: '0–100% (valid when BMS comm is normal)',
    bmsOnly: true,
    options: [
      { code: '[58] 15%', label: '15% Default', isDefault: true, description: 'Triggers low-SOC alarm when BMS-reported battery capacity falls below this percentage.' },
    ],
  },
  {
    settingNo: '59',
    name: 'Cut-off discharge SOC setting',
    category: 'bms_comm',
    register: 0xe00f,
    scaleNote: '% (0–100)',
    manualDefault: '5%',
    rangeSummary: '0–100% (valid when BMS comm is normal)',
    bmsOnly: true,
    options: [
      { code: '[59] 5%', label: '5% Default', isDefault: true, description: 'Stops battery discharging / inverter output when BMS-reported SOC falls below this percentage.' },
    ],
  },
  {
    settingNo: '60',
    name: 'Cut-off charge SOC setting',
    category: 'bms_comm',
    register: 0xe01d,
    scaleNote: '% (0–100)',
    manualDefault: '100%',
    rangeSummary: '0–100% (valid when BMS comm is normal)',
    bmsOnly: true,
    options: [
      { code: '[60] 100%', label: '100% Default', isDefault: true, description: 'Stops charging when BMS-reported SOC is greater than or equal to this percentage.' },
    ],
  },
  {
    settingNo: '61',
    name: 'Switch to mains SOC setting',
    category: 'bms_comm',
    register: 0xe01f,
    scaleNote: '% (0–100)',
    manualDefault: '10%',
    rangeSummary: '0–100% (valid when BMS comm is normal)',
    bmsOnly: true,
    options: [
      { code: '[61] 10%', label: '10% Default', isDefault: true, description: 'In SBU mode with BMS link active, switches AC loads to Mains when SOC falls below this percentage.' },
    ],
  },
  {
    settingNo: '62',
    name: 'Switch to inverter output SOC setting',
    category: 'bms_comm',
    register: 0xe020,
    scaleNote: '% (1–100)',
    manualDefault: '100%',
    rangeSummary: '1–100% (valid when BMS comm is normal)',
    bmsOnly: true,
    options: [
      { code: '[62] 100%', label: '100% Default', isDefault: true, description: 'In SBU mode with BMS link active, switches AC loads back from Mains to Inverter/Battery once SOC reaches or exceeds this value. Lower to 70–85% so solar resumes earlier!' },
    ],
  },
  // Additional Modbus-accessible SRNE registers not assigned an LCD index on all models
  {
    settingNo: 'MB',
    name: 'Max PV-only Charge Current (PvChgCurrSet)',
    category: 'charging',
    register: 0xe001,
    scaleNote: '0.1 A (600 = 60.0 A)',
    manualDefault: '80A',
    rangeSummary: '0–80A (PV MPPT limit)',
    options: [
      { code: '0xE001', label: 'PV Charger Current Cap', isDefault: true, description: 'Dedicated solar MPPT battery charge current limit (distinct from [07] 0xE20A combined PV+AC cap).' },
    ],
  },
  {
    settingNo: 'MB',
    name: 'Battery Nominal Capacity (BatRateCap)',
    category: 'battery_voltage',
    register: 0xe002,
    scaleNote: '1 Ah/LSB',
    manualDefault: '100 Ah',
    rangeSummary: '10–2000 Ah',
    options: [
      { code: '0xE002', label: 'Rated Battery Capacity (Ah)', isDefault: true, description: 'Battery bank rated Ah capacity used by the inverter internal SoC estimator.' },
    ],
  },
  {
    settingNo: 'MB',
    name: 'Battery Over-Voltage Disconnect (BatOverVolt)',
    category: 'battery_voltage',
    register: 0xe005,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '30.0V (24V)',
    rangeSummary: '18.0V–31.0V (24V bank)',
    options: [
      { code: '0xE005', label: 'Over-Voltage Cutoff', isDefault: true, description: 'Hard high-voltage protection shutdown point (Manual Battery Type table row 1).' },
    ],
  },
  {
    settingNo: 'MB',
    name: 'Charging Limit Voltage (BatChgLimitVolt)',
    category: 'battery_voltage',
    register: 0xe006,
    scaleNote: '12V-normalized × 0.1V',
    manualDefault: '28.8V (24V)',
    rangeSummary: '18.0V–31.0V (24V bank)',
    options: [
      { code: '0xE006', label: 'Charging Limit Ceiling', isDefault: true, description: 'Upper over-charging protection voltage ceiling.' },
    ],
  },
  {
    settingNo: 'MB',
    name: 'PV Output Priority (PvPowerPrioritySet)',
    category: 'switching',
    register: 0xe039,
    scaleNote: 'enum (0=Charging Priority, 1=Load Priority)',
    manualDefault: '0 (Charging Priority)',
    rangeSummary: '0 = Charging First / 1 = Load First',
    options: [
      { code: '0', modbusValue: 0, label: 'Charging Priority (Default)', isDefault: true, description: 'PV energy prioritizes charging the battery first, then supplies AC loads.' },
      { code: '1', modbusValue: 1, label: 'Load Priority', description: 'PV energy prioritizes supplying AC loads first, then charges the battery with surplus (SRNE v1.90+).' },
    ],
  },
];

/**
 * Official Manual Table — Lead-Acid Battery Type Parameters (Manual p. 32, 24V model)
 */
export const LEAD_ACID_BATTERY_TABLE_COLUMNS = ['SLD (Sealed)', 'GEL (Default)', 'FLD (Flooded)', 'User (USE)'];

export const LEAD_ACID_BATTERY_TABLE: BatteryTypePresetRow[] = [
  { parameter: 'Overvoltage disconnection voltage', settingRef: '0xE005', values: { 'SLD (Sealed)': '30.0V', 'GEL (Default)': '30.0V', 'FLD (Flooded)': '31.0V', 'User (USE)': '18–30V' } },
  { parameter: 'Battery fully charged recovery point', settingRef: '[37] 0xE00A', values: { 'SLD (Sealed)': '26.0V (Adj.)', 'GEL (Default)': '26.0V (Adj.)', 'FLD (Flooded)': '26.0V (Adj.)', 'User (USE)': '26.0V (Adj.)' } },
  { parameter: 'Equalizing charge voltage', settingRef: '[17] 0xE007', values: { 'SLD (Sealed)': '29.2V', 'GEL (Default)': '—', 'FLD (Flooded)': '29.6V', 'User (USE)': '18–30V' } },
  { parameter: 'Boost charge voltage', settingRef: '[09] 0xE008', values: { 'SLD (Sealed)': '28.8V', 'GEL (Default)': '28.4V', 'FLD (Flooded)': '29.2V', 'User (USE)': '18–30V (Adj.)' } },
  { parameter: 'Floating charge voltage', settingRef: '[11] 0xE009', values: { 'SLD (Sealed)': '27.6V', 'GEL (Default)': '27.6V', 'FLD (Flooded)': '27.6V', 'User (USE)': '18–30V (Adj.)' } },
  { parameter: 'Undervoltage alarm voltage (01 fault)', settingRef: '[14] 0xE00C', values: { 'SLD (Sealed)': '22.0V', 'GEL (Default)': '22.0V', 'FLD (Flooded)': '22.0V', 'User (USE)': '18–30V (Adj.)' } },
  { parameter: 'Undervoltage alarm recovery (01 fault)', settingRef: 'Auto', values: { 'SLD (Sealed)': '[14] + 0.4V', 'GEL (Default)': '[14] + 0.4V', 'FLD (Flooded)': '[14] + 0.4V', 'User (USE)': '[14] + 0.4V' } },
  { parameter: 'Low voltage disconnection (04 fault)', settingRef: '[12] 0xE00D', values: { 'SLD (Sealed)': '21.0V', 'GEL (Default)': '21.0V', 'FLD (Flooded)': '21.0V', 'User (USE)': '18–30V (Adj.)' } },
  { parameter: 'Low voltage disconnect recovery (04 fault)', settingRef: '[35] 0xE00B', values: { 'SLD (Sealed)': '26.0V (Adj.)', 'GEL (Default)': '26.0V (Adj.)', 'FLD (Flooded)': '26.0V (Adj.)', 'User (USE)': '26.0V (Adj.)' } },
  { parameter: 'Discharge limit voltage (immediate off)', settingRef: '[15] 0xE00E', values: { 'SLD (Sealed)': '20.0V', 'GEL (Default)': '20.0V', 'FLD (Flooded)': '20.0V', 'User (USE)': '18–30V (Adj.)' } },
  { parameter: 'Over-discharge delay time', settingRef: '[13] 0xE010', values: { 'SLD (Sealed)': '5s', 'GEL (Default)': '5s', 'FLD (Flooded)': '5s', 'User (USE)': '1–30s (Adj.)' } },
  { parameter: 'Equalizing charge duration', settingRef: '[18] 0xE011', values: { 'SLD (Sealed)': '120 min', 'GEL (Default)': '—', 'FLD (Flooded)': '120 min', 'User (USE)': '0–600 min (Adj.)' } },
  { parameter: 'Equalizing charge interval', settingRef: '[20] 0xE013', values: { 'SLD (Sealed)': '30 days', 'GEL (Default)': '—', 'FLD (Flooded)': '30 days', 'User (USE)': '0–250 days (Adj.)' } },
  { parameter: 'Boost charge duration', settingRef: '[10] 0xE012', values: { 'SLD (Sealed)': '120 min', 'GEL (Default)': '120 min', 'FLD (Flooded)': '120 min', 'User (USE)': '10–600 min (Adj.)' } },
];

/**
 * Official Manual Table — Lithium Battery Type Parameters (Manual p. 33, 24V model)
 */
export const LITHIUM_BATTERY_TABLE_COLUMNS = ['N07 (7S Ternary)', 'N08 (8S Ternary)', 'LF07 (7S LFP)', 'LF08 (8S LFP 24V)', 'LF09 (9S LFP)'];

export const LITHIUM_BATTERY_TABLE: BatteryTypePresetRow[] = [
  { parameter: 'Overvoltage disconnection voltage', settingRef: '0xE005', values: { 'N07 (7S Ternary)': '31.6V', 'N08 (8S Ternary)': '33.0V', 'LF07 (7S LFP)': '30.0V', 'LF08 (8S LFP 24V)': '30.0V', 'LF09 (9S LFP)': '33.0V' } },
  { parameter: 'Battery fully charged recovery point', settingRef: '[37] 0xE00A', values: { 'N07 (7S Ternary)': '27.4V (Adj.)', 'N08 (8S Ternary)': '30.4V (Adj.)', 'LF07 (7S LFP)': '23.2V (Adj.)', 'LF08 (8S LFP 24V)': '26.8V (Adj.)', 'LF09 (9S LFP)': '29.8V (Adj.)' } },
  { parameter: 'Equalizing charge voltage', settingRef: '[17] 0xE007', values: { 'N07 (7S Ternary)': '28.8V (Adj.)', 'N08 (8S Ternary)': '31.6V (Adj.)', 'LF07 (7S LFP)': '24.6V (Adj.)', 'LF08 (8S LFP 24V)': '28.4V (Adj.)', 'LF09 (9S LFP)': '31.6V (Adj.)' } },
  { parameter: 'Boost charge voltage', settingRef: '[09] 0xE008', values: { 'N07 (7S Ternary)': '28.8V (Adj.)', 'N08 (8S Ternary)': '31.6V (Adj.)', 'LF07 (7S LFP)': '24.6V (Adj.)', 'LF08 (8S LFP 24V)': '28.4V (Adj.)', 'LF09 (9S LFP)': '31.6V (Adj.)' } },
  { parameter: 'Floating charge voltage', settingRef: '[11] 0xE009', values: { 'N07 (7S Ternary)': '28.8V (Adj.)', 'N08 (8S Ternary)': '31.6V (Adj.)', 'LF07 (7S LFP)': '24.6V (Adj.)', 'LF08 (8S LFP 24V)': '28.4V (Adj.)', 'LF09 (9S LFP)': '31.6V (Adj.)' } },
  { parameter: 'Undervoltage alarm voltage (01 fault)', settingRef: '[14] 0xE00C', values: { 'N07 (7S Ternary)': '23.4V (Adj.)', 'N08 (8S Ternary)': '26.8V (Adj.)', 'LF07 (7S LFP)': '21.6V (Adj.)', 'LF08 (8S LFP 24V)': '24.8V (Adj.)', 'LF09 (9S LFP)': '27.8V (Adj.)' } },
  { parameter: 'Undervoltage alarm recovery (01 fault)', settingRef: 'Auto', values: { 'N07 (7S Ternary)': '[14] + 0.4V', 'N08 (8S Ternary)': '[14] + 0.4V', 'LF07 (7S LFP)': '[14] + 0.4V', 'LF08 (8S LFP 24V)': '[14] + 0.4V', 'LF09 (9S LFP)': '[14] + 0.4V' } },
  { parameter: 'Low voltage disconnection (04 fault)', settingRef: '[12] 0xE00D', values: { 'N07 (7S Ternary)': '21.0V (Adj.)', 'N08 (8S Ternary)': '24.0V (Adj.)', 'LF07 (7S LFP)': '21.0V (Adj.)', 'LF08 (8S LFP 24V)': '24.4V (Adj.)', 'LF09 (9S LFP)': '27.0V (Adj.)' } },
  { parameter: 'Low voltage disconnect recovery (04 fault)', settingRef: '[35] 0xE00B', values: { 'N07 (7S Ternary)': '26.0V (Adj.)', 'N08 (8S Ternary)': '29.6V (Adj.)', 'LF07 (7S LFP)': '23.8V (Adj.)', 'LF08 (8S LFP 24V)': '27.2V (Adj.)', 'LF09 (9S LFP)': '30.6V (Adj.)' } },
  { parameter: 'Discharge limit voltage', settingRef: '[15] 0xE00E', values: { 'N07 (7S Ternary)': '19.6V', 'N08 (8S Ternary)': '22.4V', 'LF07 (7S LFP)': '20.4V', 'LF08 (8S LFP 24V)': '23.2V', 'LF09 (9S LFP)': '26.2V' } },
  { parameter: 'Over-discharge delay time', settingRef: '[13] 0xE010', values: { 'N07 (7S Ternary)': '30s (Adj.)', 'N08 (8S Ternary)': '30s (Adj.)', 'LF07 (7S LFP)': '30s (Adj.)', 'LF08 (8S LFP 24V)': '30s (Adj.)', 'LF09 (9S LFP)': '30s (Adj.)' } },
  { parameter: 'Equalizing charge duration', settingRef: '[18] 0xE011', values: { 'N07 (7S Ternary)': '—', 'N08 (8S Ternary)': '—', 'LF07 (7S LFP)': '—', 'LF08 (8S LFP 24V)': '—', 'LF09 (9S LFP)': '—' } },
  { parameter: 'Equalizing charge interval', settingRef: '[20] 0xE013', values: { 'N07 (7S Ternary)': '—', 'N08 (8S Ternary)': '—', 'LF07 (7S LFP)': '—', 'LF08 (8S LFP 24V)': '—', 'LF09 (9S LFP)': '—' } },
  { parameter: 'Boost charge duration', settingRef: '[10] 0xE012', values: { 'N07 (7S Ternary)': '120 min', 'N08 (8S Ternary)': '120 min', 'LF07 (7S LFP)': '120 min', 'LF08 (8S LFP 24V)': '120 min', 'LF09 (9S LFP)': '120 min' } },
];

/**
 * Convert a bank voltage (e.g. 28.4V on 24V bank) to SRNE 12V-normalized 0.1V register value.
 */
export function bankVoltsToSrneReg(bankVolts: number, nominalBankVolts: number): number {
  const mult = nominalBankVolts === 48 ? 4 : nominalBankVolts === 24 ? 2 : 1;
  return Math.round((bankVolts / mult) * 10);
}

/**
 * Convert signed integer (e.g. -30°C) to 16-bit two's complement Modbus register value.
 */
export function toSigned16Reg(val: number): number {
  const r = Math.round(val);
  return r < 0 ? (0x10000 + r) & 0xffff : r & 0xffff;
}

/**
 * Validate battery & switching voltage settings against safe electrical bounds and
 * the SRNE/PowMr firmware interlock ordering.
 */
export function validatePowMrVoltages(
  s: PowMrHardwareSettings,
  nominalBankVolts: number
): string | null {
  const mult = nominalBankVolts === 48 ? 4 : nominalBankVolts === 24 ? 2 : 1;
  const minV = 9.0 * mult;
  const maxV = 16.5 * mult;

  const checks: Array<[string, number]> = [
    ['[15] Discharge Limit Voltage', s.dischargeLimitVolts],
    ['[12] Over-Discharge Voltage', s.lowVoltageDisconnect],
    ['[14] Under-Voltage Alarm', s.underVoltageWarning],
    ['[04] Battery → Utility Setpoint', s.battToUtilityVolts],
    ['[35] Undervoltage Recovery', s.lowVoltageReconnect],
    ['[37] Full-Charge Recovery', s.boostReconnectVolts],
    ['[05] Utility → Battery Setpoint', s.utilityToBattVolts],
    ['[11] Float Charge Voltage', s.floatChargeVolts],
    ['[09] Boost / Bulk Voltage', s.boostChargeVolts],
    ['[17] Equalization Voltage', s.equalizationVolts],
    ['Charging Limit Voltage', s.chargingLimitVolts],
    ['Over-Voltage Disconnect', s.overVoltageDisconnect],
  ];

  for (const [label, v] of checks) {
    if (!Number.isFinite(v) || v < minV || v > maxV) {
      return `${label} (${v}V) is outside safe bounds (${minV.toFixed(1)}V–${maxV.toFixed(1)}V) for a ${nominalBankVolts}V bank.`;
    }
  }

  if (s.dischargeLimitVolts > s.lowVoltageDisconnect) {
    return `[15] Discharge Limit (${s.dischargeLimitVolts}V) cannot exceed [12] Over-Discharge Cutoff (${s.lowVoltageDisconnect}V).`;
  }
  if (s.lowVoltageDisconnect >= s.lowVoltageReconnect) {
    return `[12] Over-Discharge Cutoff (${s.lowVoltageDisconnect}V) must be below [35] Undervoltage Recovery (${s.lowVoltageReconnect}V).`;
  }
  if (s.battToUtilityVolts >= s.utilityToBattVolts) {
    return `[04] Battery → Utility (${s.battToUtilityVolts}V) must be strictly below [05] Utility → Battery (${s.utilityToBattVolts}V).`;
  }
  if (s.floatChargeVolts > s.boostChargeVolts) {
    return `[11] Float Charge (${s.floatChargeVolts}V) cannot exceed [09] Boost / Bulk (${s.boostChargeVolts}V).`;
  }
  if (s.boostChargeVolts > s.chargingLimitVolts) {
    return `[09] Boost / Bulk (${s.boostChargeVolts}V) cannot exceed Charging Limit (${s.chargingLimitVolts}V).`;
  }
  if (s.chargingLimitVolts > s.overVoltageDisconnect) {
    return `Charging Limit (${s.chargingLimitVolts}V) cannot exceed Over-Voltage Disconnect (${s.overVoltageDisconnect}V).`;
  }
  if (s.switchToMainsSoc >= s.switchToInverterSoc) {
    return `[61] Switch to Mains SOC (${s.switchToMainsSoc}%) must be below [62] Switch to Inverter SOC (${s.switchToInverterSoc}%).`;
  }
  return null;
}

const OUTPUT_PRIORITY_LABELS: Record<number, string> = { 0: 'SOL (Solar First)', 1: 'UTI (Utility First)', 2: 'SBU (Solar→Batt→Util)' };
const CHARGER_PRIORITY_LABELS: Record<number, string> = { 0: 'CSO (Solar First)', 1: 'CUB (Mains First)', 2: 'SNU (Solar+Utility)', 3: 'OSO (Only Solar)' };
const RS485_MODE_LABELS: Record<number, string> = { 0: 'SLA (PC/Monitor)', 1: 'BMS (RS485)', 2: 'CAN-BMS' };

/**
 * Build verified SRNE / PowMr Modbus 0x06 register writes for either tab scope.
 */
export function buildPowMrModbusWrites(
  scope: 'inverter' | 'battery',
  s: PowMrHardwareSettings & { batteryNominalVolts: number; batteryCapacityAh: number }
): InverterWriteItem[] {
  const vReg = (v: number) => bankVoltsToSrneReg(v, s.batteryNominalVolts);
  const battTypeLabel = BATTERY_TYPE_OPTIONS.find((o) => o.value === s.batteryTypeCode)?.code ?? String(s.batteryTypeCode);
  const bmsProtoLabel = BMS_PROTOCOL_OPTIONS.find((o) => o.value === s.bmsProtocol)?.code ?? String(s.bmsProtocol);

  if (scope === 'inverter') {
    return [
      { addr: 0xe204, value: s.outputSourcePriority, settingNo: '01', label: 'Output Source Priority', display: OUTPUT_PRIORITY_LABELS[s.outputSourcePriority] ?? String(s.outputSourcePriority) },
      { addr: 0xe209, value: Math.round(s.acOutputFreqHz * 100), settingNo: '02', label: 'Output Frequency', display: `${s.acOutputFreqHz} Hz` },
      { addr: 0xe20b, value: s.acInputRange, settingNo: '03', label: 'AC Input Voltage Range', display: s.acInputRange === 1 ? 'UPS' : 'APL' },
      { addr: 0xe01b, value: vReg(s.battToUtilityVolts), settingNo: '04', label: 'Battery → Utility Setpoint', display: `${s.battToUtilityVolts.toFixed(1)} V` },
      { addr: 0xe022, value: vReg(s.utilityToBattVolts), settingNo: '05', label: 'Utility → Battery Setpoint', display: `${s.utilityToBattVolts.toFixed(1)} V` },
      { addr: 0xe20f, value: s.chargerSourcePriority, settingNo: '06', label: 'Charger Source Priority', display: CHARGER_PRIORITY_LABELS[s.chargerSourcePriority] ?? String(s.chargerSourcePriority) },
      { addr: 0xe20a, value: Math.round(s.maxChargeAmps * 10), settingNo: '07', label: 'Max Total Charger Current (PV+AC)', display: `${s.maxChargeAmps} A` },
      { addr: 0xe001, value: Math.round(s.maxPvChargeAmps * 10), settingNo: 'MB', label: 'Max PV-Only Charge Current', display: `${s.maxPvChargeAmps} A` },
      { addr: 0xe205, value: Math.round(s.maxAcChargeAmps * 10), settingNo: '28', label: 'Max AC Charger Current', display: `${s.maxAcChargeAmps} A` },
      { addr: 0xe037, value: s.hybridOutputMode, settingNo: '34', label: 'Hybrid Output Function', display: s.hybridOutputMode === 1 ? 'Lod (Hybrid)' : 'DIS' },
      { addr: 0xe039, value: s.pvOutputPriority, settingNo: 'MB', label: 'PV Output Priority', display: s.pvOutputPriority === 1 ? 'Load First' : 'Charging First' },
      { addr: 0xe20c, value: s.powerSavingMode ? 1 : 0, settingNo: '22', label: 'Power Saving Mode', display: s.powerSavingMode ? 'ENA' : 'DIS' },
      { addr: 0xe20d, value: s.overloadAutoRestart ? 1 : 0, settingNo: '23', label: 'Restart When Overload', display: s.overloadAutoRestart ? 'ENA' : 'DIS' },
      { addr: 0xe20e, value: s.overTempAutoRestart ? 1 : 0, settingNo: '24', label: 'Restart When Over-Temp', display: s.overTempAutoRestart ? 'ENA' : 'DIS' },
      { addr: 0xe210, value: s.buzzerEnabled ? 1 : 0, settingNo: '25', label: 'Alarm Enable', display: s.buzzerEnabled ? 'ENA' : 'DIS' },
      { addr: 0xe211, value: s.sourceLossAlarm ? 1 : 0, settingNo: '26', label: 'Source-Loss Beep', display: s.sourceLossAlarm ? 'ENA' : 'DIS' },
      { addr: 0xe212, value: s.overloadBypass ? 1 : 0, settingNo: '27', label: 'Bypass Output When Overload', display: s.overloadBypass ? 'ENA' : 'DIS' },
      { addr: 0xe214, value: s.splitPhaseEnabled ? 1 : 0, settingNo: '29', label: 'Split Phase Transformer', display: s.splitPhaseEnabled ? 'ENA' : 'DIS' },
      { addr: 0xe215, value: s.rs485CommMode, settingNo: '32', label: 'RS485-2 Comm Mode', display: RS485_MODE_LABELS[s.rs485CommMode] ?? String(s.rs485CommMode) },
      { addr: 0xe21b, value: s.bmsProtocol, settingNo: '33', label: 'BMS Comm Protocol', display: bmsProtoLabel, bmsOnly: true },
      { addr: 0xe208, value: Math.round(s.acOutputVolts * 10), settingNo: '38', label: 'AC Output Voltage (Standby Only)', display: `${s.acOutputVolts} Vac`, standbyOnly: true },
    ];
  }

  return [
    { addr: 0xe004, value: s.batteryTypeCode, settingNo: '08', label: 'Battery Type', display: battTypeLabel },
    { addr: 0xe002, value: Math.round(s.batteryCapacityAh), settingNo: 'MB', label: 'Battery Capacity (Ah)', display: `${s.batteryCapacityAh} Ah` },
    { addr: 0xe005, value: vReg(s.overVoltageDisconnect), settingNo: 'MB', label: 'Over-Voltage Disconnect', display: `${s.overVoltageDisconnect.toFixed(1)} V` },
    { addr: 0xe006, value: vReg(s.chargingLimitVolts), settingNo: 'MB', label: 'Charging Limit Voltage', display: `${s.chargingLimitVolts.toFixed(1)} V` },
    { addr: 0xe008, value: vReg(s.boostChargeVolts), settingNo: '09', label: 'Boost / Bulk Charge Voltage', display: `${s.boostChargeVolts.toFixed(1)} V` },
    { addr: 0xe012, value: Math.round(s.boostMinutes), settingNo: '10', label: 'Boost Charge Time', display: `${s.boostMinutes} min` },
    { addr: 0xe009, value: vReg(s.floatChargeVolts), settingNo: '11', label: 'Floating Charge Voltage', display: `${s.floatChargeVolts.toFixed(1)} V` },
    { addr: 0xe00a, value: vReg(s.boostReconnectVolts), settingNo: '37', label: 'Full-Charge Recovery Point', display: `${s.boostReconnectVolts.toFixed(1)} V` },
    { addr: 0xe00b, value: vReg(s.lowVoltageReconnect), settingNo: '35', label: 'Undervoltage Recovery Point', display: `${s.lowVoltageReconnect.toFixed(1)} V` },
    { addr: 0xe00c, value: vReg(s.underVoltageWarning), settingNo: '14', label: 'Under-Voltage Alarm', display: `${s.underVoltageWarning.toFixed(1)} V` },
    { addr: 0xe00d, value: vReg(s.lowVoltageDisconnect), settingNo: '12', label: 'Over-Discharge Voltage (Delay Off)', display: `${s.lowVoltageDisconnect.toFixed(1)} V` },
    { addr: 0xe010, value: Math.round(s.overDischargeDelaySec), settingNo: '13', label: 'Over-Discharge Delay Time', display: `${s.overDischargeDelaySec} s` },
    { addr: 0xe00e, value: vReg(s.dischargeLimitVolts), settingNo: '15', label: 'Discharge Limit Voltage (Immediate)', display: `${s.dischargeLimitVolts.toFixed(1)} V` },
    { addr: 0xe206, value: s.equalizationEnabled ? 1 : 0, settingNo: '16', label: 'Battery Equalization Enable', display: s.equalizationEnabled ? 'ENA' : 'DIS' },
    { addr: 0xe007, value: vReg(s.equalizationVolts), settingNo: '17', label: 'Equalization Charge Voltage', display: `${s.equalizationVolts.toFixed(1)} V` },
    { addr: 0xe011, value: Math.round(s.equalizationMinutes), settingNo: '18', label: 'Equalized Charge Time', display: `${s.equalizationMinutes} min` },
    { addr: 0xe023, value: Math.round(s.equalizationTimeoutMin), settingNo: '19', label: 'Equalized Timeout', display: `${s.equalizationTimeoutMin} min` },
    { addr: 0xe013, value: Math.round(s.equalizationIntervalDays), settingNo: '20', label: 'Equalization Interval', display: `${s.equalizationIntervalDays} days` },
    { addr: 0xdf0d, value: s.equalizeImmediately ? 1 : 0, settingNo: '21', label: 'Equalize Immediately (One-Shot)', display: s.equalizeImmediately ? 'START' : 'STOP', oneShotAction: true },
    { addr: 0xe01c, value: Math.round(s.stopChargingAmps * 10), settingNo: '57', label: 'Stop Charging Current', display: `${s.stopChargingAmps.toFixed(1)} A` },
    { addr: 0xe015, value: toSigned16Reg(s.chargeHighTempC), settingNo: 'MB', label: 'Charge High-Temp Limit', display: `${s.chargeHighTempC} °C` },
    { addr: 0xe016, value: toSigned16Reg(s.chargeLowTempC), settingNo: 'MB', label: 'Charge Low-Temp Limit', display: `${s.chargeLowTempC} °C` },
    { addr: 0xe01e, value: Math.round(s.dischargeAlarmSoc), settingNo: '58', label: 'Discharge Alarm SOC', display: `${s.dischargeAlarmSoc}%`, bmsOnly: true },
    { addr: 0xe00f, value: Math.round(s.cutoffDischargeSoc), settingNo: '59', label: 'Cut-Off Discharge SOC', display: `${s.cutoffDischargeSoc}%`, bmsOnly: true },
    { addr: 0xe01d, value: Math.round(s.cutoffChargeSoc), settingNo: '60', label: 'Cut-Off Charge SOC', display: `${s.cutoffChargeSoc}%`, bmsOnly: true },
    { addr: 0xe01f, value: Math.round(s.switchToMainsSoc), settingNo: '61', label: 'Switch to Mains SOC', display: `${s.switchToMainsSoc}%`, bmsOnly: true },
    { addr: 0xe020, value: Math.round(s.switchToInverterSoc), settingNo: '62', label: 'Switch to Inverter SOC', display: `${s.switchToInverterSoc}%`, bmsOnly: true },
  ];
}
