import { describe, it, expect } from 'vitest';
import { efficiency, lossWatts, aggregateStats, totalKWh } from '../src/lib/metrics';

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
  it('returns >100 when inverter exceeds solar (physically impossible but should not crash)', () => {
    const out = efficiency({ solarWatts: 100, inverterWatts: 150 });
    expect(out).toBeGreaterThan(100);
    expect(out).toBe(150);
  });
});

describe('lossWatts()', () => {
  it('clamps negative results to zero', () => {
    expect(lossWatts({ solarWatts: 100, inverterWatts: 150 })).toBe(0);
  });
  it('returns solar - inverter when positive', () => {
    expect(lossWatts({ solarWatts: 1000, inverterWatts: 950 })).toBe(50);
  });
  it('returns 0 for non-finite', () => {
    expect(lossWatts({ solarWatts: NaN, inverterWatts: 50 })).toBe(0);
  });
});

describe('aggregateStats()', () => {
  it('returns zeroed stats for empty input', () => {
    const out = aggregateStats([]);
    expect(out.totalLogs).toBe(0);
    expect(out.peakSolarWatts).toBe(0);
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
});
