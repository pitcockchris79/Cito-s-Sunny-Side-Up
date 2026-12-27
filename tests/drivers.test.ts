import { describe, expect, it } from 'vitest';
import {
  PROTOCOLS,
  INVERTER_MODELS,
  getModelById,
  getProtocolById,
  getModelsForProtocol,
} from '../src/lib/inverters.js';
import {
  autoDetectProtocol,
  buildExpectedSpec,
  buildModbusReadHolding,
  buildModbusReadInput,
  buildVoltronicCommand,
  compareRawAgainstExpected,
  decodeDeyeSolark,
  decodeGrowattBlocks,
  decodeLuxPowerBlocks,
  decodePowMrBlocks,
  decodeQpiwsWarnings,
  modbusCrc16,
  parseRawFrame,
  voltronicCrc16,
} from '../server/drivers/index.js';

describe('Inverter Catalog & Model Profiles', () => {
  it('every model references a valid protocol', () => {
    const protoIds = new Set(PROTOCOLS.map((p) => p.id));
    for (const m of INVERTER_MODELS) {
      expect(protoIds.has(m.protocolId)).toBe(true);
      expect(m.nominalVolts).toBeGreaterThanOrEqual(12);
    }
  });

  it('returns PowMr LMV3K24V-H as default model profile', () => {
    const m = getModelById('powmr-lmv3k24v-h');
    expect(m.protocolId).toBe('powmr_srne');
    expect(m.ratedAcWatts).toBe(3000);
    expect(getProtocolById(m.protocolId).supportsRemoteWrite).toBe(true);
    expect(getModelsForProtocol('voltronic_qpigs').length).toBeGreaterThanOrEqual(3);
  });
});

describe('Voltronic / Axpert PI30 (QPIGS) Driver', () => {
  it('computes XMODEM CRC-16 for QPIGS matching Voltronic spec (0xB7A9)', () => {
    expect(voltronicCrc16('QPIGS')).toBe(0xb7a9);
    const cmd = buildVoltronicCommand('QPIGS');
    expect(cmd.length).toBe(8);
    expect(cmd[5]).toBe(0xb7);
    expect(cmd[6]).toBe(0xa9);
    expect(cmd[7]).toBe(0x0d);
  });

  it('auto-detects and parses a live-format QPIGS solar + battery frame', () => {
    const frame = '(000.0 00.0 120.1 60.0 0540 0480 016 385 52.40 008 084 0038 06.5 142.0 52.45 00000 00010110 00 00 00920 010';
    expect(autoDetectProtocol(frame)).toBe('voltronic_qpigs');
    const res = parseRawFrame('auto', frame, getModelById('eg4-3000ehv-48'));
    expect(res).not.toBeNull();
    expect(res!.protocolId).toBe('voltronic_qpigs');
    expect(res!.reading.inverterVolts).toBe(120.1);
    expect(res!.reading.inverterWatts).toBe(480);
    expect(res!.reading.solarVolts).toBe(142.0);
    expect(res!.reading.solarWatts).toBe(920);
    expect(res!.reading.batteryVolts).toBe(52.4);
    expect(res!.reading.batteryAmps).toBe(-8); // negative = charging
    expect(res!.reading.batterySoC).toBe(84);
    expect(res!.reading.efficiency).toBeGreaterThan(80);
    expect(res!.reading.efficiency).toBeLessThanOrEqual(94.5);
  });

  it('decodes QPIWS warning bitstrings cleanly', () => {
    // Bit 9 = Over-temperature, Bit 16 = Overload
    const bits = '00000000010000001000000000000000';
    const warnings = decodeQpiwsWarnings(bits);
    expect(warnings).toContain('Over-temperature');
    expect(warnings).toContain('Overload');
  });
});

describe('Victron VE.Direct Driver', () => {
  it('auto-detects and parses a SmartSolar MPPT VE.Direct text block', () => {
    const block = [
      'PID\t0xA053',
      'V\t26850',
      'I\t12400',
      'VPV\t68400',
      'PPV\t340',
      'CS\t3',
      'ERR\t0',
      'H20\t125',
      'SOC\t845',
    ].join('\r\n');
    expect(autoDetectProtocol(block)).toBe('victron_vedirect');
    const res = parseRawFrame('auto', block);
    expect(res).not.toBeNull();
    expect(res!.protocolId).toBe('victron_vedirect');
    expect(res!.reading.batteryVolts).toBe(26.85);
    expect(res!.reading.batteryAmps).toBe(-12.4); // negative = charging
    expect(res!.reading.solarVolts).toBe(68.4);
    expect(res!.reading.solarWatts).toBe(340);
    expect(res!.reading.batterySoC).toBe(85);
    expect(res!.reading.extra?.mode).toBe('Bulk');
  });
});

describe('PowMr / SRNE Modbus RTU Driver', () => {
  it('builds valid Modbus RTU read-holding frame with CRC-16', () => {
    const frame = buildModbusReadHolding(1, 0x0100, 16);
    expect(frame.length).toBe(8);
    expect(frame[0]).toBe(1);
    expect(frame[1]).toBe(3);
    const expectedCrc = modbusCrc16(frame.subarray(0, 6));
    expect(frame[6]).toBe(expectedCrc & 0xff);
    expect(frame[7]).toBe((expectedCrc >> 8) & 0xff);
  });

  it('decodes PowMr blocks and derives DC-bus battery discharge when 0x0102 reads 0A', () => {
    const b0 = [72, 256, 0, 0, 0, 0, 0, 720, 15, 108, 0, 0, 0, 0, 0, 0];
    const b1 = [3, 0, 3850, 0, 0, 0, 1200, 35, 6000, 0, 0, 420, 440, 14, 0, 0];
    const b2 = [310, 365, 0, 0, 0, 0];
    const reading = decodePowMrBlocks({ b0, b1, b2 }, getModelById('powmr-lmv3k24v-h'));
    expect(reading).not.toBeNull();
    expect(reading!.batterySoC).toBe(72);
    expect(reading!.batteryVolts).toBe(25.6);
    expect(reading!.solarWatts).toBe(108);
    expect(reading!.inverterWatts).toBe(420);
    // Deficit = (420 + loss) - 108 > 0 -> derived positive discharge amps
    expect(reading!.batteryAmps).toBeGreaterThan(10);
    expect(reading!.panelTemp).toBe(36.5);
  });

  it('decodes full SRNE P01/P02/Fault/F02D/Config blocks with exact register alignment and signed temps', () => {
    // 0x0100..0x010F: SoC=88%, Batt=26.8V, BattA=-18.5A (charging), BattTemp=-2.5C (0xFFE7),
    // PV=74.2V / 12.0A / 890W, ChargeState=2 (Boost CV), TotalChargePower=1120W
    const b0 = [88, 268, 0x10000 - 185, 0x10000 - 25, 0, 0, 0, 742, 120, 890, 890, 2, 0, 0, 1120, 0];
    // 0x0210..0x021F: MachineState=4 (Mains Bypass), Bus=392.0V, Mains=121.0V / 9.5A / 60.01Hz,
    // Inv=120.5V / Ind=2.0A / 60.00Hz, LoadCurrA(0x0219)=6.4A, LoadW=760W, LoadVA=780VA, LineChgCurr(0x021E)=15.0A, Load%=25%
    const b1 = [4, 0, 3920, 1210, 95, 6001, 1205, 20, 6000, 64, 0, 760, 780, 0, 150, 25];
    // 0x0220..0x0225: DCDC=41.2C, Inv=44.8C, Trans=49.5C, Ambient=-1.0C (0xFFF6), Ibuck1(0x0224)=32.4A
    const b2 = [412, 448, 495, 0x10000 - 10, 324, 0];
    // 0x0204..0x0207: Fault [01] BatVoltLow + [14] OverloadInverter
    const bFault = [1, 14, 0, 0];
    // 0xF02D..0xF03F (19 regs): 32-bit LE word order for lifetime PV/Load kWh
    const bStats = new Array(19).fill(0);
    bStats[0] = 65;    // BatChgAHToday = 65 Ah
    bStats[1] = 42;    // BatDischgAHToday = 42 Ah
    bStats[2] = 48;    // GeneratEnergyToday = 4.8 kWh
    bStats[3] = 36;    // UsedEnergyToday = 3.6 kWh
    bStats[4] = 128;   // WorkDaysTotal = 128 days
    bStats[11] = 0x2710; bStats[12] = 0x0001; // (1<<16)+10000 = 75536 -> 7553.6 kWh lifetime PV
    bStats[13] = 0x1388; bStats[14] = 0x0000; // 5000 -> 500.0 kWh lifetime Load
    bStats[15] = 12;   // LineChgAHToday = 12 Ah
    bStats[16] = 15;   // LoadConsumLineToday = 1.5 kWh
    bStats[18] = 95;   // LineWorkTimeToday = 95 min

    const bCfg = {
      outputPriority: 2,      // SBU
      chargerPriority: 3,     // OSO
      maxAcChargeAmps: 200,   // 20.0 A
      maxTotalChargeAmps: 600,// 60.0 A
      ratedBattVolts: 24,
      batteryType: 8,         // LF08
      boostVoltsRaw: 142,     // 28.4 V on 24V bank
      floatVoltsRaw: 136,     // 27.2 V on 24V bank
      battToUtilRaw: 122,     // 24.4 V on 24V bank
      utilToBattRaw: 134,     // 26.8 V on 24V bank
    };

    const reading = decodePowMrBlocks(
      { b0, b1, b2, bFault, bStats, bCfg },
      getModelById('powmr-lmv3k24v-h')
    );
    expect(reading).not.toBeNull();
    expect(reading!.inverterAmps).toBe(6.4); // prefers 0x0219 LoadCurrA over 0x0217 InvCurrA
    expect(reading!.extra?.loadAmps).toBe(6.4);
    expect(reading!.extra?.inverterInductiveAmps).toBe(2.0);
    expect(reading!.extra?.acChargeAmps).toBe(15.0); // true 0x021E LineChgCurr, NOT 0x0219!
    expect(reading!.extra?.chargeState).toBe(2);
    expect(reading!.extra?.chargeStateLabel).toBe('Boost / Const Voltage');
    expect(reading!.extra?.totalChargeWatts).toBe(1120);
    expect(reading!.extra?.batteryTempC).toBe(-2.5);
    expect(reading!.extra?.dcdcTempC).toBe(41.2);
    expect(reading!.extra?.heatsinkTempC).toBe(44.8);
    expect(reading!.extra?.transformerTempC).toBe(49.5);
    expect(reading!.extra?.ambientTempC).toBe(-1.0);
    expect(reading!.extra?.pvBattChargeAmps).toBe(32.4); // 0x0224 Ibuck1
    expect(reading!.extra?.faultCodes).toBe('1,14');
    expect(reading!.extra?.faultCodeCount).toBe(2);
    expect(reading!.extra?.faultSummary).toBe('[01] BatVoltLow · [14] OverloadInverter');
    expect(reading!.extra?.invPvTodayKwh).toBe(4.8);
    expect(reading!.extra?.invPvTotalKwh).toBe(7553.6);
    expect(reading!.extra?.invLoadTotalKwh).toBe(500.0);
    expect(reading!.extra?.invBypassTodayMin).toBe(95);
    expect(reading!.extra?.cfgOutputPriorityCode).toBe('SBU');
    expect(reading!.extra?.cfgChargerPriorityCode).toBe('OSO');
    expect(reading!.extra?.cfgBoostVolts).toBe(28.4);
    expect(reading!.extra?.cfgFloatVolts).toBe(27.2);
    expect(reading!.extra?.cfgBattToUtilVolts).toBe(24.4);
    expect(reading!.extra?.cfgUtilToBattVolts).toBe(26.8);
  });
});

describe('EG4 / LuxPower Modbus Driver', () => {
  it('builds FC 0x04 input-register read frame with CRC-16', () => {
    const f = buildModbusReadInput(1, 0, 32);
    expect(f[1]).toBe(0x04);
    const crc = modbusCrc16(f.subarray(0, 6));
    expect(f[6]).toBe(crc & 0xff);
    expect(f[7]).toBe((crc >> 8) & 0xff);
  });

  it('auto-detects and decodes EG4 6000XP input registers', () => {
    const input0 = new Array(32).fill(0);
    input0[0] = 0x14; // PV + Off-Grid
    input0[1] = 2850; // PV1 285.0V
    input0[2] = 2900; // PV2 290.0V
    input0[4] = 532;  // Batt 53.2V
    input0[5] = (98 << 8) | 86; // SoH 98%, SoC 86%
    input0[7] = 1400; // PV1 1400W
    input0[8] = 1200; // PV2 1200W
    input0[10] = 650; // Batt charge 650W
    input0[12] = 2400; // Grid 240.0V
    input0[15] = 6000; // 60.00Hz
    input0[20] = 2402; // EPS 240.2V
    input0[23] = 6000; // EPS 60.00Hz
    input0[24] = 1800; // EPS 1800W
    input0[25] = 1920; // EPS 1920VA
    const payload = JSON.stringify({ input0, input64: [32, 39] });
    expect(autoDetectProtocol(payload)).toBe('luxpower_eg4');
    const res = parseRawFrame('auto', payload, getModelById('eg4-6000xp'));
    expect(res).not.toBeNull();
    expect(res!.reading.solarWatts).toBe(2600);
    expect(res!.reading.inverterWatts).toBe(1800);
    expect(res!.reading.batterySoC).toBe(86);
    expect(res!.reading.batteryAmps).toBeLessThan(0); // charging
    expect(res!.reading.panelTemp).toBe(39);
  });
});

describe('Deye / Sol-Ark Modbus Driver', () => {
  it('auto-detects and decodes Sol-Ark 12K holding registers', () => {
    const payload = JSON.stringify({
      deyeRegs: {
        '91': 1385,  // 38.5C heatsink
        '109': 3400, // PV1 340V
        '111': 3300, // PV2 330V
        '150': 2410, // Grid 241V
        '169': 0,    // Grid 0W
        '178': 2100, // Load 2100W
        '182': 78,   // SoC 78%
        '183': 5280, // Batt 52.80V
        '186': 1600, // PV1 1600W
        '187': 1500, // PV2 1500W
        '190': 65536 - 900, // -900W charging
        '191': 65536 - 1705, // -17.05A charging
        '192': 6000, // 60.00Hz
      },
    });
    expect(autoDetectProtocol(payload)).toBe('deye_solark');
    const res = parseRawFrame('auto', payload, getModelById('solark-12k'));
    expect(res).not.toBeNull();
    expect(res!.reading.solarWatts).toBe(3100);
    expect(res!.reading.inverterWatts).toBe(2100);
    expect(res!.reading.batteryVolts).toBe(52.8);
    expect(res!.reading.batteryAmps).toBe(-17.05);
    expect(res!.reading.panelTemp).toBe(38.5);
  });
});

describe('Growatt SPF Modbus Driver', () => {
  it('auto-detects and decodes Growatt SPF 3000TL input registers', () => {
    const growatt0 = new Array(38).fill(0);
    growatt0[0] = 12;   // PV Charge & Discharge
    growatt0[1] = 1450; // PV1 145.0V
    growatt0[4] = 8500; // PV1 850.0W
    growatt0[10] = 11000; // AC Out 1100.0W
    growatt0[12] = 11500; // AC Out 1150.0VA
    growatt0[17] = 5180; // Batt 51.80V
    growatt0[18] = 64;   // SoC 64%
    growatt0[22] = 1205; // AC Out 120.5V
    growatt0[23] = 6000; // 60.00Hz
    growatt0[25] = 372;  // 37.2C
    growatt0[27] = 365;  // 36.5% load
    growatt0[34] = 95;   // 9.5A out
    const payload = JSON.stringify({ growatt0 });
    expect(autoDetectProtocol(payload)).toBe('growatt_modbus');
    const res = parseRawFrame('auto', payload, getModelById('growatt-spf-3000tl-lvm'));
    expect(res).not.toBeNull();
    expect(res!.reading.solarWatts).toBe(850);
    expect(res!.reading.inverterWatts).toBe(1100);
    expect(res!.reading.batteryVolts).toBe(51.8);
    expect(res!.reading.batterySoC).toBe(64);
    expect(res!.reading.batteryAmps).toBeGreaterThan(0); // discharging deficit
    expect(res!.reading.panelTemp).toBe(37.2);
  });
});

describe('Raw Debug Expected-vs-Actual Compare', () => {
  it('passes golden expected sample frames across all 6 protocols', () => {
    const pairs: Array<[Parameters<typeof buildExpectedSpec>[0], string]> = [
      ['powmr_srne', 'powmr-lmv3k24v-h'],
      ['voltronic_qpigs', 'eg4-3000ehv-48'],
      ['luxpower_eg4', 'eg4-6000xp'],
      ['deye_solark', 'solark-12k'],
      ['growatt_modbus', 'growatt-spf-3000tl-lvm'],
      ['victron_vedirect', 'victron-smartsolar-mppt'],
    ];
    for (const [proto, modelId] of pairs) {
      const spec = buildExpectedSpec(proto, modelId);
      const cmp = compareRawAgainstExpected(proto, spec.sampleRawFrame, modelId);
      expect(cmp.parseSuccess, `parse failed for ${proto}`).toBe(true);
      expect(cmp.ok, `mismatches for ${proto}: ${JSON.stringify(cmp.rows)}`).toBe(true);
      expect(cmp.summary.mismatches).toBe(0);
    }
  });

  it('flags 10x battery voltage scaling mismatch with an actionable hint', () => {
    const b0 = [75, 2560, 0, 0, 0, 0, 0, 720, 15, 108, 0, 0, 0, 0, 0, 0]; // 256.0V instead of 25.6V
    const b1 = [3, 0, 3850, 0, 0, 0, 1200, 35, 6000, 0, 0, 420, 440, 14, 0, 0];
    const b2 = [310, 365, 0, 0, 0, 0];
    const cmp = compareRawAgainstExpected('powmr_srne', JSON.stringify({ b0, b1, b2 }), 'powmr-lmv3k24v-h');
    expect(cmp.ok).toBe(false);
    const battRow = cmp.rows.find((r) => r.field === 'batteryVolts');
    expect(battRow?.status).toBe('MISMATCH');
    expect(battRow?.hint).toMatch(/10x too high/i);
  });
});
