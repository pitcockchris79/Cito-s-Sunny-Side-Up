import {
  getModelById,
  getProtocolById,
  type InverterModelProfile,
  type ProtocolId,
} from '../../src/lib/inverters.js';
import { autoDetectProtocol, parseRawFrame, type NormalizedTelemetry } from './index.js';

export interface ExpectedProtocolSpec {
  protocolId: ProtocolId;
  protocolName: string;
  transport: string;
  frameFormat: string;
  sampleRawFrame: string;
  expectedFields: Array<{
    field: string;
    unit: string;
    expectedRange: string;
    sampleValue: string;
  }>;
}

export interface ComparisonRow {
  field: string;
  unit: string;
  expectedRange: string;
  expectedSample: string;
  actualValue: string;
  status: 'OK' | 'WARN' | 'MISMATCH' | 'MISSING';
  hint?: string;
}

export interface RawComparisonResult {
  ok: boolean;
  protocolId: ProtocolId;
  modelId: string;
  modelName: string;
  parseSuccess: boolean;
  parseError?: string;
  summary: {
    passed: number;
    warnings: number;
    mismatches: number;
    missing: number;
  };
  expectedSpec: ExpectedProtocolSpec;
  parsedReading: NormalizedTelemetry | null;
  rows: ComparisonRow[];
}

/**
 * Generates a realistic golden "expected raw frame" for a given protocol + model profile
 * so users/testers can see exactly what the wire payload should look like.
 */
export function buildExpectedSpec(protocolId: ProtocolId, modelId?: string): ExpectedProtocolSpec {
  const proto = getProtocolById(protocolId);
  const model = getModelById(modelId);
  const vNom = model.nominalVolts;
  const battSampleV = Number((vNom * 1.07).toFixed(2)); // ~25.7V on 24V, ~51.4V on 48V
  const acSampleV = model.acNominalVolts;
  const acSampleW = Math.round(Math.min(1200, Math.max(250, model.ratedAcWatts * 0.25)));
  const pvSampleW = Math.round(Math.min(1800, Math.max(300, model.maxPvWatts * 0.35)));
  const pvSampleV = vNom === 48 ? 180.0 : 72.0;
  const pvSampleA = Number((pvSampleW / pvSampleV).toFixed(1));

  let frameFormat = 'Normalized JSON LogEntry';
  let sampleRawFrame = JSON.stringify({
    solarVolts: pvSampleV,
    solarAmps: pvSampleA,
    solarWatts: pvSampleW,
    inverterVolts: acSampleV,
    inverterWatts: acSampleW,
    batteryVolts: battSampleV,
    batterySoC: 78,
    gridFreq: 60.0,
  }, null, 2);

  if (protocolId === 'powmr_srne') {
    frameFormat = 'Modbus RTU FC 0x03 JSON dump: { b0[16] @ 0x0100, b1[16] @ 0x0210, b2[6] @ 0x0220, bFault[4] @ 0x0204 }';
    const acLoadA10 = Math.round((acSampleW / acSampleV) * 10);
    const pvBattA10 = Math.round((pvSampleW / battSampleV) * 10);
    const loadPct = Math.round((acSampleW / Math.max(1, model.ratedAcWatts)) * 100);
    const b0 = [78, Math.round(battSampleV * 10), 0, 245, 0, 0, 0, Math.round(pvSampleV * 10), Math.round(pvSampleA * 10), pvSampleW, pvSampleW, 1, 0, 0, pvSampleW, 0];
    const b1 = [5, 0, 3850, 0, 0, 0, Math.round(acSampleV * 10), acLoadA10, 6000, acLoadA10, 0, acSampleW, Math.round(acSampleW * 1.05), 0, 0, loadPct];
    const b2 = [310, 365, 340, 255, pvBattA10, 0];
    const bFault = [0, 0, 0, 0];
    sampleRawFrame = JSON.stringify({ b0, b1, b2, bFault });
  } else if (protocolId === 'voltronic_qpigs') {
    frameFormat = 'ASCII PI30 QPIGS response starting with "(" (17–21 space-separated fields + CRC + CR)';
    const va = Math.round(acSampleW * 1.08);
    sampleRawFrame = `(000.0 00.0 ${acSampleV.toFixed(1)} 60.0 ${String(va).padStart(4, '0')} ${String(acSampleW).padStart(4, '0')} 025 385 ${battSampleV.toFixed(2)} 005 078 0036 ${pvSampleA.toFixed(1).padStart(4, '0')} ${pvSampleV.toFixed(1)} ${battSampleV.toFixed(2)} 00000 00010110 00 00 ${String(pvSampleW).padStart(5, '0')} 010`;
  } else if (protocolId === 'luxpower_eg4') {
    frameFormat = 'Modbus RTU FC 0x04 JSON dump: { input0[32] @ reg 0, input64[4] @ reg 64 }';
    const input0 = new Array(32).fill(0);
    input0[0] = 0x14;
    input0[1] = Math.round(pvSampleV * 10);
    input0[4] = Math.round(battSampleV * 10);
    input0[5] = (98 << 8) | 78;
    input0[7] = pvSampleW;
    input0[10] = Math.max(0, pvSampleW - acSampleW);
    input0[12] = Math.round(acSampleV * 10);
    input0[15] = 6000;
    input0[20] = Math.round(acSampleV * 10);
    input0[23] = 6000;
    input0[24] = acSampleW;
    input0[25] = Math.round(acSampleW * 1.06);
    sampleRawFrame = JSON.stringify({ input0, input64: [32, 37, 0, 0] });
  } else if (protocolId === 'deye_solark') {
    frameFormat = 'Modbus RTU FC 0x03 JSON map: { deyeRegs: { "91", "109", "150", "169", "178", "182", "183", "186", "190", "191", "192" } }';
    sampleRawFrame = JSON.stringify({
      deyeRegs: {
        '91': 1370,
        '109': Math.round(pvSampleV * 10),
        '150': Math.round(acSampleV * 10),
        '169': 0,
        '178': acSampleW,
        '182': 78,
        '183': Math.round(battSampleV * 100),
        '186': pvSampleW,
        '190': 0,
        '191': 0,
        '192': 6000,
      },
    });
  } else if (protocolId === 'growatt_modbus') {
    frameFormat = 'Modbus RTU FC 0x04 JSON dump: { growatt0[38] @ reg 0 }';
    const growatt0 = new Array(38).fill(0);
    growatt0[0] = 12;
    growatt0[1] = Math.round(pvSampleV * 10);
    growatt0[4] = pvSampleW * 10;
    growatt0[10] = acSampleW * 10;
    growatt0[12] = Math.round(acSampleW * 1.05) * 10;
    growatt0[17] = Math.round(battSampleV * 100);
    growatt0[18] = 78;
    growatt0[22] = Math.round(acSampleV * 10);
    growatt0[23] = 6000;
    growatt0[25] = 365;
    growatt0[27] = 250;
    growatt0[34] = Math.round((acSampleW / acSampleV) * 10);
    sampleRawFrame = JSON.stringify({ growatt0 });
  } else if (protocolId === 'victron_vedirect') {
    frameFormat = 'VE.Direct ASCII tab-delimited key/value block (V mV, I mA, VPV mV, PPV W, CS, ERR, SOC 0.1%)';
    sampleRawFrame = [
      'PID\t0xA053',
      `V\t${Math.round(battSampleV * 1000)}`,
      'I\t10500',
      `VPV\t${Math.round(pvSampleV * 1000)}`,
      `PPV\t${pvSampleW}`,
      'CS\t3',
      'ERR\t0',
      'SOC\t780',
    ].join('\n');
  }

  return {
    protocolId,
    protocolName: proto.name,
    transport: proto.transport,
    frameFormat,
    sampleRawFrame,
    expectedFields: [
      {
        field: 'batteryVolts',
        unit: 'V',
        expectedRange: `${(vNom * 0.78).toFixed(1)} – ${(vNom * 1.32).toFixed(1)} V (${vNom}V class)`,
        sampleValue: `${battSampleV} V`,
      },
      {
        field: 'batterySoC',
        unit: '%',
        expectedRange: '0 – 100 %',
        sampleValue: '78 %',
      },
      {
        field: 'solarVolts',
        unit: 'V',
        expectedRange: '0 – 500 V',
        sampleValue: `${pvSampleV} V`,
      },
      {
        field: 'solarWatts',
        unit: 'W',
        expectedRange: `0 – ${Math.round(model.maxPvWatts * 1.25)} W`,
        sampleValue: `${pvSampleW} W`,
      },
      {
        field: 'inverterVolts',
        unit: 'V',
        expectedRange: model.ratedAcWatts > 0
          ? `0 (standby) or ${(acSampleV * 0.85).toFixed(0)} – ${(acSampleV * 1.15).toFixed(0)} V`
          : '0 V (MPPT only)',
        sampleValue: model.ratedAcWatts > 0 ? `${acSampleV} V` : '0 V',
      },
      {
        field: 'inverterWatts',
        unit: 'W',
        expectedRange: `0 – ${Math.round(model.ratedAcWatts * 1.25)} W`,
        sampleValue: model.ratedAcWatts > 0 ? `${acSampleW} W` : '0 W',
      },
      {
        field: 'gridFreq',
        unit: 'Hz',
        expectedRange: model.ratedAcWatts > 0 ? '0 or 48.0 – 62.0 Hz' : 'N/A',
        sampleValue: model.ratedAcWatts > 0 ? '60.0 Hz' : '--',
      },
      {
        field: 'panelTemp',
        unit: '°C',
        expectedRange: '-20 – 95 °C',
        sampleValue: '36.5 °C',
      },
    ],
  };
}

function checkRange(
  field: string,
  unit: string,
  actual: number | undefined,
  min: number,
  max: number,
  expectedRange: string,
  expectedSample: string,
  allowZero = false
): ComparisonRow {
  if (actual === undefined || !Number.isFinite(actual)) {
    return { field, unit, expectedRange, expectedSample, actualValue: '--', status: 'MISSING' };
  }
  const actualStr = `${actual} ${unit}`.trim();
  if ((allowZero && actual === 0) || (actual >= min && actual <= max)) {
    return { field, unit, expectedRange, expectedSample, actualValue: actualStr, status: 'OK' };
  }
  // Auto-detect classic 10x / 100x / 0.1x scaling mistakes
  let hint: string | undefined;
  if (max > 0 && actual / 10 >= min && actual / 10 <= max) {
    hint = `Looks 10x too high — likely missing a 0.1x register multiplier (actual/10 = ${(actual / 10).toFixed(2)} ${unit}).`;
  } else if (max > 0 && actual / 100 >= min && actual / 100 <= max) {
    hint = `Looks 100x too high — likely missing a 0.01x register multiplier (actual/100 = ${(actual / 100).toFixed(2)} ${unit}).`;
  } else if (actual > 0 && actual * 10 >= min && actual * 10 <= max) {
    hint = `Looks 10x too low — check register scaling (actual*10 = ${(actual * 10).toFixed(2)} ${unit}).`;
  } else {
    hint = `Out of expected engineering range (${expectedRange}) — check register offset or model voltage class.`;
  }
  return { field, unit, expectedRange, expectedSample, actualValue: actualStr, status: 'MISMATCH', hint };
}

/**
 * Compares a raw inverter dump against the selected protocol + model profile's
 * expected wire spec and physical engineering ranges.
 */
export function compareRawAgainstExpected(
  protocolId: ProtocolId | 'auto',
  rawFrame: string,
  modelId?: string
): RawComparisonResult {
  const model: InverterModelProfile = getModelById(modelId);
  const effectiveProto: ProtocolId = protocolId === 'auto' ? model.protocolId : protocolId;
  const expectedSpec = buildExpectedSpec(effectiveProto, model.id);

  const parsed = parseRawFrame(protocolId, rawFrame, model);
  if (!parsed) {
    const detected = autoDetectProtocol(rawFrame);
    const mismatchMsg = detected && detected !== effectiveProto
      ? `This raw frame is '${detected}', but '${effectiveProto}' is selected. Switch Protocol Family to '${detected}' or click Load Sample.`
      : `Frame did not match ${expectedSpec.protocolName} format. Expected: ${expectedSpec.frameFormat}`;
    return {
      ok: false,
      protocolId: effectiveProto,
      modelId: model.id,
      modelName: model.displayName,
      parseSuccess: false,
      parseError: mismatchMsg,
      summary: { passed: 0, warnings: 0, mismatches: 1, missing: expectedSpec.expectedFields.length },
      expectedSpec,
      parsedReading: null,
      rows: expectedSpec.expectedFields.map((f) => ({
        field: f.field,
        unit: f.unit,
        expectedRange: f.expectedRange,
        expectedSample: f.sampleValue,
        actualValue: 'PARSE FAILED',
        status: 'MISMATCH',
        hint: detected && detected !== effectiveProto
          ? `Detected '${detected}' frame instead of '${effectiveProto}'.`
          : `Could not parse raw frame as ${effectiveProto}.`,
      })),
    };
  }

  const r = parsed.reading;
  const vNom = model.nominalVolts;
  const acNom = model.acNominalVolts;
  const ef = expectedSpec.expectedFields;

  const rows: ComparisonRow[] = [
    checkRange('batteryVolts', 'V', r.batteryVolts, vNom * 0.78, vNom * 1.32, ef[0].expectedRange, ef[0].sampleValue, false),
    checkRange('batterySoC', '%', r.batterySoC, 0, 100, ef[1].expectedRange, ef[1].sampleValue, true),
    checkRange('solarVolts', 'V', r.solarVolts, 0, 500, ef[2].expectedRange, ef[2].sampleValue, true),
    checkRange('solarWatts', 'W', r.solarWatts, 0, model.maxPvWatts * 1.25, ef[3].expectedRange, ef[3].sampleValue, true),
    model.ratedAcWatts > 0
      ? checkRange('inverterVolts', 'V', r.inverterVolts, acNom * 0.85, acNom * 1.15, ef[4].expectedRange, ef[4].sampleValue, true)
      : checkRange('inverterVolts', 'V', r.inverterVolts, 0, 1, ef[4].expectedRange, ef[4].sampleValue, true),
    checkRange('inverterWatts', 'W', r.inverterWatts, 0, model.ratedAcWatts * 1.25, ef[5].expectedRange, ef[5].sampleValue, true),
    model.ratedAcWatts > 0
      ? checkRange('gridFreq', 'Hz', r.gridFreq, 48, 62, ef[6].expectedRange, ef[6].sampleValue, true)
      : { field: 'gridFreq', unit: 'Hz', expectedRange: 'N/A', expectedSample: '--', actualValue: '--', status: 'OK' },
    checkRange('panelTemp', '°C', r.panelTemp, -20, 95, ef[7].expectedRange, ef[7].sampleValue, true),
  ];

  // Add efficiency sanity check
  if (r.efficiency > 95.5) {
    rows.push({
      field: 'efficiency',
      unit: '%',
      expectedRange: '0 – 95.5 %',
      expectedSample: '88.5 %',
      actualValue: `${r.efficiency} %`,
      status: 'WARN',
      hint: 'Efficiency > 95.5% suggests unmetered DC input or scaling drift.',
    });
  } else {
    rows.push({
      field: 'efficiency',
      unit: '%',
      expectedRange: '0 – 95.5 %',
      expectedSample: '88.5 %',
      actualValue: `${r.efficiency} %`,
      status: 'OK',
    });
  }

  const passed = rows.filter((x) => x.status === 'OK').length;
  const warnings = rows.filter((x) => x.status === 'WARN').length;
  const mismatches = rows.filter((x) => x.status === 'MISMATCH').length;
  const missing = rows.filter((x) => x.status === 'MISSING').length;

  return {
    ok: mismatches === 0,
    protocolId: parsed.protocolId,
    modelId: model.id,
    modelName: model.displayName,
    parseSuccess: true,
    summary: { passed, warnings, mismatches, missing },
    expectedSpec,
    parsedReading: r,
    rows,
  };
}
