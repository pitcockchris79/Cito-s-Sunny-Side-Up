import { describe, it, expect } from 'vitest';
import {
  DEFAULT_POWMR_HARDWARE_SETTINGS,
  LEAD_ACID_BATTERY_TABLE,
  LITHIUM_BATTERY_TABLE,
  POWMR_MANUAL_SETTINGS,
  SOLAR_MODE_PRESETS,
  bankVoltsToSrneReg,
  buildPowMrModbusWrites,
  toSigned16Reg,
  validatePowMrVoltages,
} from '../src/lib/powmrParameters';

describe('PowMr POW-LVM3K-24V-H manual catalog & SRNE Modbus map', () => {
  it('contains all official LCD setting numbers from [00] through [62]', () => {
    const expectedNos = [
      '00', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10',
      '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21',
      '22', '23', '24', '25', '26', '27', '28', '29', '32', '33', '34',
      '35', '37', '38', '40', '57', '58', '59', '60', '61', '62',
    ];
    const present = new Set(POWMR_MANUAL_SETTINGS.map((s) => s.settingNo));
    for (const no of expectedNos) {
      expect(present.has(no), `Missing setting [${no}]`).toBe(true);
    }
  });

  it('includes complete Lead-Acid and Lithium manual battery tables', () => {
    expect(LEAD_ACID_BATTERY_TABLE.length).toBe(14);
    expect(LITHIUM_BATTERY_TABLE.length).toBe(14);
  });

  it('normalizes bank voltages to SRNE 12V × 0.1V scale accurately', () => {
    expect(bankVoltsToSrneReg(14.4, 12)).toBe(144);
    expect(bankVoltsToSrneReg(28.4, 24)).toBe(142);
    expect(bankVoltsToSrneReg(26.8, 24)).toBe(134);
    expect(bankVoltsToSrneReg(57.6, 48)).toBe(144);
  });

  it('encodes negative temperatures as 16-bit two-complement', () => {
    expect(toSigned16Reg(0)).toBe(0);
    expect(toSigned16Reg(55)).toBe(55);
    expect(toSigned16Reg(-30)).toBe(0xffe2);
  });

  it('maps critical SRNE Modbus registers to verified addresses (fixing legacy shifts)', () => {
    const invWrites = buildPowMrModbusWrites('inverter', {
      ...DEFAULT_POWMR_HARDWARE_SETTINGS,
      batteryNominalVolts: 24,
      batteryCapacityAh: 100,
    });
    const bySetting = (no: string) => invWrites.find((w) => w.settingNo === no);

    expect(bySetting('01')?.addr).toBe(0xe204); // Output Source Priority
    expect(bySetting('02')?.addr).toBe(0xe209); // Output Frequency
    expect(bySetting('03')?.addr).toBe(0xe20b); // AC Input Range (was wrongly 0xE206)
    expect(bySetting('04')?.addr).toBe(0xe01b); // Battery -> Utility Setpoint
    expect(bySetting('05')?.addr).toBe(0xe022); // Utility -> Battery Setpoint
    expect(bySetting('06')?.addr).toBe(0xe20f); // Charger Source Priority
    expect(bySetting('07')?.addr).toBe(0xe20a); // Max Total Charger Current (PV+AC)
    expect(bySetting('22')?.addr).toBe(0xe20c); // Power Saving Mode
    expect(bySetting('23')?.addr).toBe(0xe20d); // Restart When Overload
    expect(bySetting('24')?.addr).toBe(0xe20e); // Restart When Over-Temp
    expect(bySetting('25')?.addr).toBe(0xe210); // Alarm Enable
    expect(bySetting('26')?.addr).toBe(0xe211); // Source-Loss Beep
    expect(bySetting('27')?.addr).toBe(0xe212); // Bypass Output When Overload
    expect(bySetting('28')?.addr).toBe(0xe205); // Max AC Charger Current
    expect(bySetting('29')?.addr).toBe(0xe214); // Split Phase
    expect(bySetting('32')?.addr).toBe(0xe215); // RS485-2 Comm
    expect(bySetting('33')?.addr).toBe(0xe21b); // BMS Protocol
    expect(bySetting('34')?.addr).toBe(0xe037); // Hybrid Output Function
    expect(bySetting('38')?.addr).toBe(0xe208); // AC Output Voltage
    expect(bySetting('38')?.standbyOnly).toBe(true);

    const battWrites = buildPowMrModbusWrites('battery', {
      ...DEFAULT_POWMR_HARDWARE_SETTINGS,
      batteryNominalVolts: 24,
      batteryCapacityAh: 100,
    });
    const bBySetting = (no: string) => battWrites.find((w) => w.settingNo === no);

    expect(bBySetting('08')?.addr).toBe(0xe004); // Battery Type
    expect(bBySetting('09')?.addr).toBe(0xe008); // Boost Voltage (was wrongly 0xE009)
    expect(bBySetting('10')?.addr).toBe(0xe012); // Boost Charge Time
    expect(bBySetting('11')?.addr).toBe(0xe009); // Float Voltage (was wrongly 0xE00A)
    expect(bBySetting('37')?.addr).toBe(0xe00a); // Full-Charge Recovery Point
    expect(bBySetting('35')?.addr).toBe(0xe00b); // Undervoltage Recovery Point
    expect(bBySetting('14')?.addr).toBe(0xe00c); // Undervoltage Alarm
    expect(bBySetting('12')?.addr).toBe(0xe00d); // Over-Discharge Voltage
    expect(bBySetting('13')?.addr).toBe(0xe010); // Over-Discharge Delay
    expect(bBySetting('15')?.addr).toBe(0xe00e); // Discharge Limit Voltage
    expect(bBySetting('16')?.addr).toBe(0xe206); // Equalization Enable
    expect(bBySetting('17')?.addr).toBe(0xe007); // Equalization Voltage
    expect(bBySetting('18')?.addr).toBe(0xe011); // Equalized Time
    expect(bBySetting('19')?.addr).toBe(0xe023); // Equalized Timeout
    expect(bBySetting('20')?.addr).toBe(0xe013); // Equalization Interval
    expect(bBySetting('21')?.addr).toBe(0xdf0d); // Equalize Immediately
    expect(bBySetting('21')?.oneShotAction).toBe(true);
    expect(bBySetting('57')?.addr).toBe(0xe01c); // Stop Charging Current
    expect(bBySetting('58')?.addr).toBe(0xe01e); // Discharge Alarm SOC
    expect(bBySetting('59')?.addr).toBe(0xe00f); // Cutoff Discharge SOC
    expect(bBySetting('60')?.addr).toBe(0xe01d); // Cutoff Charge SOC
    expect(bBySetting('61')?.addr).toBe(0xe01f); // Switch to Mains SOC
    expect(bBySetting('62')?.addr).toBe(0xe020); // Switch to Inverter SOC
  });

  it('validates defaults and all solar presets cleanly, and blocks invalid interlocks', () => {
    expect(validatePowMrVoltages(DEFAULT_POWMR_HARDWARE_SETTINGS, 24)).toBeNull();
    for (const preset of SOLAR_MODE_PRESETS) {
      const merged = { ...DEFAULT_POWMR_HARDWARE_SETTINGS, ...preset.patch };
      expect(validatePowMrVoltages(merged, 24), `Preset ${preset.id} failed validation`).toBeNull();
    }

    // [04] >= [05] must fail
    expect(
      validatePowMrVoltages(
        { ...DEFAULT_POWMR_HARDWARE_SETTINGS, battToUtilityVolts: 27.0, utilityToBattVolts: 26.8 },
        24
      )
    ).toContain('[04]');

    // [11] Float > [09] Boost must fail
    expect(
      validatePowMrVoltages(
        { ...DEFAULT_POWMR_HARDWARE_SETTINGS, floatChargeVolts: 28.8, boostChargeVolts: 28.4 },
        24
      )
    ).toContain('[11]');

    // [61] >= [62] must fail
    expect(
      validatePowMrVoltages(
        { ...DEFAULT_POWMR_HARDWARE_SETTINGS, switchToMainsSoc: 80, switchToInverterSoc: 80 },
        24
      )
    ).toContain('[61]');
  });
});
