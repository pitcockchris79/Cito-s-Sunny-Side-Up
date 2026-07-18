/**
 * Pure metric calculations extracted from App.tsx so they're:
 *  1. Testable in isolation (vitest)
 *  2. Reusable from server.ts (seed generator)
 *  3. Defensive against divide-by-zero and bad inputs
 */

export interface EfficiencyInput {
  solarWatts: number;
  inverterWatts: number;
}

/**
 * Inverter efficiency as a percentage of (AC out / DC in) * 100.
 * Returns 0 when DC input is non-positive (no solar → no meaningful ratio).
 * Rounded to one decimal to match what the dashboard displays.
 */
export function efficiency({ solarWatts, inverterWatts }: EfficiencyInput): number {
  if (!Number.isFinite(solarWatts) || !Number.isFinite(inverterWatts)) return 0;
  if (solarWatts <= 0) return 0;
  const pct = (inverterWatts / solarWatts) * 100;
  return Math.round(pct * 10) / 10;
}

/** Power dissipated by the inverter (W). Clamped to non-negative. */
export function lossWatts({ solarWatts, inverterWatts }: EfficiencyInput): number {
  if (!Number.isFinite(solarWatts) || !Number.isFinite(inverterWatts)) return 0;
  return Math.max(0, solarWatts - inverterWatts);
}

export interface StatsLog {
  solarWatts: number;
  inverterWatts: number;
  efficiency: number;
  lossWatts: number;
  solarAmps: number;
  inverterAmps: number;
}

export interface AggregateStats {
  totalLogs: number;
  avgSolarWatts: number;
  avgInverterWatts: number;
  avgEfficiency: number;
  peakSolarWatts: number;
  peakInverterWatts: number;
  peakSolarAmps: number;
  peakInverterAmps: number;
  totalLossWatts: number;
}

const EMPTY_STATS: AggregateStats = {
  totalLogs: 0,
  avgSolarWatts: 0,
  avgInverterWatts: 0,
  avgEfficiency: 0,
  peakSolarWatts: 0,
  peakInverterWatts: 0,
  peakSolarAmps: 0,
  peakInverterAmps: 0,
  totalLossWatts: 0,
};

/**
 * Aggregate dashboard stats over a sequence of logs.
 * Mirrors the useMemo block in App.tsx but as a pure function.
 */
export function aggregateStats<T extends StatsLog>(logs: T[]): AggregateStats {
  if (logs.length === 0) return { ...EMPTY_STATS };

  let totalInput = 0;
  let totalOutput = 0;
  let totalEff = 0;
  let peakDC = 0;
  let peakAC = 0;
  let peakDCAmps = 0;
  let peakACAmps = 0;
  let totalLoss = 0;
  for (const log of logs) {
    totalInput += log.solarWatts;
    totalOutput += log.inverterWatts;
    totalEff += log.efficiency;
    if (log.solarWatts > peakDC) peakDC = log.solarWatts;
    if (log.inverterWatts > peakAC) peakAC = log.inverterWatts;
    if (log.solarAmps > peakDCAmps) peakDCAmps = log.solarAmps;
    if (log.inverterAmps > peakACAmps) peakACAmps = log.inverterAmps;
    totalLoss += log.lossWatts;
  }
  return {
    totalLogs: logs.length,
    avgSolarWatts: Math.round(totalInput / logs.length),
    avgInverterWatts: Math.round(totalOutput / logs.length),
    avgEfficiency: Math.round((totalEff / logs.length) * 10) / 10,
    peakSolarWatts: peakDC,
    peakInverterWatts: peakAC,
    peakSolarAmps: peakDCAmps,
    peakInverterAmps: peakACAmps,
    totalLossWatts: totalLoss,
  };
}

/**
 * Trapezoidal integration of inverter AC power over time → kWh.
 * - 1 sample: assume 1h of operation, yields (inverterWatts * 1 / 1000)
 * - n samples: sum (avgWatts * hoursBetween) / 1000 across adjacent samples
 * - gaps > 24h are dropped (don't trust freeze-and-resume intervals)
 */
export function totalKWh(logs: { timestamp: string; inverterWatts: number }[]): number {
  if (logs.length === 0) return 0;
  if (logs.length === 1) {
    const wh = logs[0].inverterWatts * 1;
    return Math.round((wh / 1000) * 100) / 100;
  }
  const sorted = [...logs].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  let sum = 0;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const hours = (new Date(curr.timestamp).getTime() - new Date(prev.timestamp).getTime()) / 3_600_000;
    if (hours <= 0 || hours >= 24) continue;
    const avgW = (prev.inverterWatts + curr.inverterWatts) / 2;
    sum += (avgW * hours) / 1000;
  }
  return Math.round(sum * 100) / 100;
}
