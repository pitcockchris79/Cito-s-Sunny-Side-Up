import { describe, it, expect } from 'vitest';
import {
  efficiency,
  lossWatts,
  aggregateStats,
  totalKWh,
  isBatteryAssisted,
  apparentPowerVA,
  powerFactor,
  estimateBatteryCapacity,
  lttbDownsample,
} from '../src/lib/metrics';

describe('efficiency()', () => {
  it('returns 0 when solarWatts is 0 (avoid div-by-zero)', () => {
    expect(efficiency({ solarWatts: 0, inverterWatts: 100 })).toBe(0);
  });
  it('returns 0 when solarWatts is negative', () => {
    expect(efficiency({ solarWatts: -5, inverterWatts: 100 })).toBe(0);
  });
  it('returns 0 when inputs are non-finite', () => {
    expect(efficiency({ solarWatts: NaN, inverterWatts: 100 })).toBe(0);
    expect(efficiency({ solarWatts: 100, inverterWatts: Infinity })).toBe(0);
  });
  it('rounds to one decimal place', () => {
    expect(efficiency({ solarWatts: 1000, inverterWatts: 962 })).toBe(96.2);
    expect(efficiency({ solarWatts: 100, inverterWatts: 33 })).toBe(33);
    expect(efficiency({ solarWatts: 200, inverterWatts: 100 })).toBe(50);
  });
  it('clamps negative ratios to 0', () => {
    expect(efficiency({ solarWatts: 100, inverterWatts: -10 })).toBe(0);
    expect(efficiency({ solarWatts: 100, inverterWatts: -200 })).toBe(0);
  });
  it('clamps battery-assist (>100%) ratio to 100', () => {
    // AC > DC means the LFP bank is feeding the inverter; physically the
    // inverter still has a sub-100% conversion ratio, so the panel ratio
    // gets pinned at 100% and `isBatteryAssisted()` carries the real story.
    expect(efficiency({ solarWatts: 100, inverterWatts: 150 })).toBe(100);
    expect(efficiency({ solarWatts: 100, inverterWatts: 99 })).toBe(99);
  });
});

describe('isBatteryAssisted()', () => {
  it('is true when AC > DC', () => {
    expect(isBatteryAssisted({ solarWatts: 100, inverterWatts: 101 })).toBe(true);
    expect(isBatteryAssisted({ solarWatts: 100, inverterWatts: 250 })).toBe(true);
  });
  it('is false when AC <= DC', () => {
    expect(isBatteryAssisted({ solarWatts: 100, inverterWatts: 100 })).toBe(false);
    expect(isBatteryAssisted({ solarWatts: 100, inverterWatts: 50 })).toBe(false);
    expect(isBatteryAssisted({ solarWatts: 100, inverterWatts: -10 })).toBe(false);
  });
  it('is false when solar is zero / non-finite (nothing to assist)', () => {
    expect(isBatteryAssisted({ solarWatts: 0, inverterWatts: 100 })).toBe(false);
    expect(isBatteryAssisted({ solarWatts: -5, inverterWatts: 100 })).toBe(false);
    expect(isBatteryAssisted({ solarWatts: NaN, inverterWatts: 50 })).toBe(false);
    expect(isBatteryAssisted({ solarWatts: 50, inverterWatts: Infinity })).toBe(false);
  });
});

describe('lossWatts()', () => {
  it('clamps negative results to zero (battery-discharge / regen case)', () => {
    expect(lossWatts({ solarWatts: 100, inverterWatts: 150 })).toBe(0);
    expect(lossWatts({ solarWatts: 100, inverterWatts: 100 })).toBe(0);
    expect(lossWatts({ solarWatts: 100, inverterWatts: -50 })).toBe(0);
  });
  it('returns solar - inverter when positive', () => {
    expect(lossWatts({ solarWatts: 1000, inverterWatts: 950 })).toBe(50);
  });
  it('returns 0 for non-finite', () => {
    expect(lossWatts({ solarWatts: NaN, inverterWatts: 50 })).toBe(0);
    expect(lossWatts({ solarWatts: 50, inverterWatts: Infinity })).toBe(0);
  });
});

describe('aggregateStats()', () => {
  it('returns zeroed stats for empty input', () => {
    const out = aggregateStats([]);
    expect(out.totalLogs).toBe(0);
    expect(out.peakSolarWatts).toBe(0);
    expect(out.peakInverterWatts).toBe(0);
    expect(out.peakReverseInverterWatts).toBe(0);
    expect(out.avgEfficiency).toBe(0);
  });
  it('computes peaks, averages, and totals correctly', () => {
    const logs = [
      { solarWatts: 1000, inverterWatts: 950, efficiency: 95, lossWatts: 50, solarAmps: 3, inverterAmps: 4 },
      { solarWatts: 1500, inverterWatts: 1450, efficiency: 96.7, lossWatts: 50, solarAmps: 5, inverterAmps: 6 },
      { solarWatts: 800, inverterWatts: 770, efficiency: 96.3, lossWatts: 30, solarAmps: 2.5, inverterAmps: 3.2 },
    ];
    const out = aggregateStats(logs);
    expect(out.totalLogs).toBe(3);
    expect(out.peakSolarWatts).toBe(1500);
    expect(out.peakInverterWatts).toBe(1450);
    expect(out.peakSolarAmps).toBe(5);
    expect(out.peakInverterAmps).toBe(6);
    expect(out.avgSolarWatts).toBe(Math.round((1000+1500+800) / 3)); // 1100
    expect(out.avgInverterWatts).toBe(Math.round((950+1450+770) / 3)); // 1056
    expect(out.avgEfficiency).toBe(96); // rounded average of 95+96.7+96.3 = 96 (1dp)
    expect(out.totalLossWatts).toBe(130);
    expect(out.peakReverseInverterWatts).toBe(0);
    expect(out.peakReverseInverterAmps).toBe(0);
  });
  it('separates forward peak from reverse peak (regen / battery discharge)', () => {
    const logs = [
      { solarWatts: 1000, inverterWatts: 950, efficiency: 95, lossWatts: 50, solarAmps: 3, inverterAmps: 4 },
      { solarWatts: 200, inverterWatts: -150, efficiency: 0, lossWatts: 0, solarAmps: 0.6, inverterAmps: -0.6 },
      { solarWatts: 50, inverterWatts: -300, efficiency: 0, lossWatts: 0, solarAmps: 0.2, inverterAmps: -1.2 },
      { solarWatts: 1800, inverterWatts: 1750, efficiency: 97.2, lossWatts: 50, solarAmps: 6, inverterAmps: 7 },
    ];
    const out = aggregateStats(logs);
    expect(out.peakInverterWatts).toBe(1750); // highest forward
    expect(out.peakReverseInverterWatts).toBe(-300); // most-negative AC flow
    expect(out.peakInverterAmps).toBe(7);
    expect(out.peakReverseInverterAmps).toBe(-1.2);
  });
});

describe('totalKWh()', () => {
  it('returns 0 for empty logs', () => {
    expect(totalKWh([])).toBe(0);
  });
  it('for a single log, assumes 1h of operation', () => {
    expect(totalKWh([{ timestamp: '2026-07-18T10:00:00Z', inverterWatts: 1000 }])).toBe(1);
  });
  it('integrates two samples spaced one hour apart', () => {
    const out = totalKWh([
      { timestamp: '2026-07-18T10:00:00Z', inverterWatts: 1000 },
      { timestamp: '2026-07-18T11:00:00Z', inverterWatts: 2000 },
    ]);
    // avg = 1500W, hours = 1, kWh = 1.5
    expect(out).toBe(1.5);
  });
  it('drops gaps > 24h (returns 0 for n>1 with no integratable pairs)', () => {
    const out = totalKWh([
      { timestamp: '2026-07-18T10:00:00Z', inverterWatts: 1000 },
      { timestamp: '2026-07-20T10:00:00Z', inverterWatts: 1000 }, // 48h gap
    ]);
    // Both pairs exceed 24h cap; integration yields 0
    expect(out).toBe(0);
  });
  it('orders unsorted input chronologically (sort fixes non-monotonic)', () => {
    // Out-of-order input is sorted ascending before integrating, so reversed
    // timestamps still produce a valid result.
    const out = totalKWh([
      { timestamp: '2026-07-18T11:00:00Z', inverterWatts: 2000 },
      { timestamp: '2026-07-18T10:00:00Z', inverterWatts: 1000 },
    ]);
    expect(out).toBe(1.5);
  });
  it('clamps negative inverterWatts to 0 in trapezoidal integration', () => {
    // Sample pair was producing a small yield but a regen spike in the middle
    // used to subtract from the total. Now regen counts as zero load.
    const out = totalKWh([
      { timestamp: '2026-07-18T10:00:00Z', inverterWatts: 1000 },
      { timestamp: '2026-07-18T11:00:00Z', inverterWatts: -2000 },
    ]);
    // avg = max(0, 1000) + max(0, -2000) over 2 / hours = 1 → 0.5 kWh
    expect(out).toBe(0.5);
  });
  it('clamps a single negative log to 0 (single-sample path)', () => {
    expect(totalKWh([{ timestamp: '2026-07-18T10:00:00Z', inverterWatts: -500 }])).toBe(0);
  });
});

describe('apparentPowerVA() & powerFactor()', () => {
  it('computes apparent VA and power factor for normal loads', () => {
    expect(apparentPowerVA(120, 5)).toBe(600);
    expect(powerFactor(540, 120, 5)).toBe(0.9);
  });
  it('returns null below noise floor (default 30 VA)', () => {
    expect(powerFactor(10, 120, 0.1)).toBeNull();
  });
  it('clamps PF to [0, 1]', () => {
    expect(powerFactor(700, 120, 5)).toBe(1);
  });
});

describe('estimateBatteryCapacity()', () => {
  it('returns learning state on empty logs', () => {
    const res = estimateBatteryCapacity([]);
    expect(res.estimatedAh).toBeNull();
    expect(res.confidence).toBe('learning');
  });

  it('estimates Ah, kWh, SoH, and runtime from Coulomb-counted discharge cycles', () => {
    const base = new Date('2026-11-26T10:00:00Z').getTime();
    const logs = Array.from({ length: 13 }, (_, i) => ({
      timestamp: new Date(base + i * 5 * 60_000).toISOString(),
      batteryVolts: 26.4,
      batteryAmps: 20, // positive = discharging
      batterySoC: Math.round(100 - (i / 12) * 20),
    }));
    const res = estimateBatteryCapacity(logs, { ratedAh: 100, nominalVolts: 24 });
    expect(res.estimatedAh).toBeCloseTo(100, 0);
    expect(res.estimatedKwh).toBeCloseTo(2.4, 1);
    expect(res.sohPct).toBeCloseTo(100, 0);
    expect(res.cyclesAnalyzed).toBe(1);
    expect(res.runtimeHours).not.toBeNull();
    expect(res.runtimeHours!).toBeGreaterThan(3);
  });

  it('estimates online internal resistance (R_int) from step-load edges and charge ETA when charging', () => {
    const base = new Date('2026-12-06T12:00:00Z').getTime();
    const logs = [
      { timestamp: new Date(base).toISOString(), batteryVolts: 26.8, batteryAmps: 2, batterySoC: 70 },
      // +20A load step -> -0.8V sag => R_int = 0.8 / 20 = 40 mΩ
      { timestamp: new Date(base + 10_000).toISOString(), batteryVolts: 26.0, batteryAmps: 22, batterySoC: 70 },
      // Transition to -10A charging (-32A step -> +1.28V rise => 40 mΩ)
      { timestamp: new Date(base + 20_000).toISOString(), batteryVolts: 27.28, batteryAmps: -10, batterySoC: 70 },
      { timestamp: new Date(base + 30_000).toISOString(), batteryVolts: 27.2, batteryAmps: -10, batterySoC: 70 },
      { timestamp: new Date(base + 40_000).toISOString(), batteryVolts: 27.2, batteryAmps: -10, batterySoC: 70 },
      { timestamp: new Date(base + 50_000).toISOString(), batteryVolts: 27.2, batteryAmps: -10, batterySoC: 70 },
    ];
    const res = estimateBatteryCapacity(logs, { ratedAh: 100, nominalVolts: 24, batteryType: 'LiFePO4' });
    expect(res.internalResistanceMohm).not.toBeNull();
    expect(res.internalResistanceMohm!).toBeCloseTo(40, 0);
    expect(res.irCompensatedVolts).not.toBeNull();
    expect(res.chargeEtaHours).not.toBeNull();
    expect(res.chargeEtaHours!).toBeGreaterThan(2);
  });
});

describe('lttbDownsample()', () => {
  it('preserves endpoints and sharp transient peaks that stride sampling drops', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: i, y: i === 53 ? 2500 : 100 }));
    const out = lttbDownsample(pts, 10, (p) => p.x, (p) => p.y);
    expect(out.length).toBe(10);
    expect(out[0].x).toBe(0);
    expect(out[out.length - 1].x).toBe(99);
    expect(out.some((p) => p.y === 2500)).toBe(true);
  });
});
