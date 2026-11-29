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
  buildModbusReadHolding,
  buildVoltronicCommand,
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
});
