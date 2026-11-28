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
 * Clamped to [0, 100]: when AC > DC the inverter is being assisted by the
 * battery bank — see `isBatteryAssisted()` for that mode.
 * Rounded to one decimal to match what the dashboard displays.
 */
export function efficiency({ solarWatts, inverterWatts }: EfficiencyInput): number {
  if (!Number.isFinite(solarWatts) || !Number.isFinite(inverterWatts)) return 0;
  if (solarWatts <= 0) return 0;
  const pct = (inverterWatts / solarWatts) * 100;
  const clamped = Math.max(0, Math.min(100, pct));
  return Math.round(clamped * 10) / 10;
}

/**
 * True when the inverter is delivering more AC power than the panels are
 * producing at that instant — i.e. the LFP bank is making up the difference.
 * In that case `efficiency()` clamps to 100% and `isBatteryAssisted()` lets
 * the UI swap to a battery-assist badge rather than implying >100% conversion.
 */
export function isBatteryAssisted({ solarWatts, inverterWatts }: EfficiencyInput): boolean {
  if (!Number.isFinite(solarWatts) || !Number.isFinite(inverterWatts)) return false;
  if (solarWatts <= 0) return false;
  return inverterWatts > solarWatts;
}

/**
 * Power dissipated by the inverter (W).
 * Only meaningful during forward solar→AC conversion. Returns 0 when:
 *  - inputs are non-finite
 *  - solarWatts is non-positive (no solar, no solar-side loss)
 *  - inverterWatts > solarWatts (LFP bank is assisting; nothing is owed to
 *    solar-side conversion loss)
 *  - inverterWatts < 0 (regen / grid-export: inverter thermal loss is
 *    out-of-scope here)
 */
export function lossWatts({ solarWatts, inverterWatts }: EfficiencyInput): number {
  if (!Number.isFinite(solarWatts) || !Number.isFinite(inverterWatts)) return 0;
  if (solarWatts <= 0) return 0;
  if (inverterWatts > solarWatts) return 0;
  if (inverterWatts < 0) return 0;
  return solarWatts - inverterWatts;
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
  /** Highest *forward* AC load seen (inverterWatts > 0). */
  peakInverterWatts: number;
  /** Most-negative AC flow seen (regen / grid export). Zero when none. */
  peakReverseInverterWatts: number;
  peakSolarAmps: number;
  /** Highest forward AC current seen (inverterAmps > 0). */
  peakInverterAmps: number;
  /** Most-negative AC current seen. Zero when none. */
  peakReverseInverterAmps: number;
  totalLossWatts: number;
}

const EMPTY_STATS: AggregateStats = {
  totalLogs: 0,
  avgSolarWatts: 0,
  avgInverterWatts: 0,
  avgEfficiency: 0,
  peakSolarWatts: 0,
  peakInverterWatts: 0,
  peakReverseInverterWatts: 0,
  peakSolarAmps: 0,
  peakInverterAmps: 0,
  peakReverseInverterAmps: 0,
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
  let peakReverseAC = 0;
  let peakDCAmps = 0;
  let peakACAmps = 0;
  let peakReverseACAmps = 0;
  let totalLoss = 0;
  for (const log of logs) {
    totalInput += log.solarWatts;
    totalOutput += log.inverterWatts;
    totalEff += log.efficiency;
    if (log.solarWatts > peakDC) peakDC = log.solarWatts;
    if (log.inverterWatts > peakAC) peakAC = log.inverterWatts;
    if (log.inverterWatts < peakReverseAC) peakReverseAC = log.inverterWatts;
    if (log.solarAmps > peakDCAmps) peakDCAmps = log.solarAmps;
    if (log.inverterAmps > peakACAmps) peakACAmps = log.inverterAmps;
    if (log.inverterAmps < peakReverseACAmps) peakReverseACAmps = log.inverterAmps;
    totalLoss += log.lossWatts;
  }
  return {
    totalLogs: logs.length,
    avgSolarWatts: Math.round(totalInput / logs.length),
    avgInverterWatts: Math.round(totalOutput / logs.length),
    avgEfficiency: Math.round((totalEff / logs.length) * 10) / 10,
    peakSolarWatts: peakDC,
    peakInverterWatts: peakAC,
    peakReverseInverterWatts: peakReverseAC,
    peakSolarAmps: peakDCAmps,
    peakInverterAmps: peakACAmps,
    peakReverseInverterAmps: peakReverseACAmps,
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
    const wh = Math.max(0, logs[0].inverterWatts) * 1;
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
    // Negative inverterWatts (regen / grid export) doesn't add to home-load yield.
    // Forward power from battery discharge still counts as AC delivered.
    const prevW = Math.max(0, prev.inverterWatts);
    const currW = Math.max(0, curr.inverterWatts);
    const avgW = (prevW + currW) / 2;
    sum += (avgW * hours) / 1000;
  }
  return Math.round(sum * 100) / 100;
}

/**
 * Apparent AC power in VA (|V| * |A|). Returns null if inputs are missing/non-finite.
 */
export function apparentPowerVA(volts?: number | null, amps?: number | null): number | null {
  if (typeof volts !== 'number' || typeof amps !== 'number') return null;
  if (!Number.isFinite(volts) || !Number.isFinite(amps)) return null;
  if (volts <= 0 || amps < 0) return null;
  return Math.round(Math.abs(volts * amps));
}

/**
 * AC Power Factor = Real Power (W) / Apparent Power (VA), clamped to [0, 1].
 * Returns null below `minVA` (default 30 VA) so idle CT offset noise doesn't
 * display misleading PF readings.
 */
export function powerFactor(
  watts?: number | null,
  volts?: number | null,
  amps?: number | null,
  minVA = 30
): number | null {
  if (typeof watts !== 'number' || !Number.isFinite(watts)) return null;
  const va = apparentPowerVA(volts, amps);
  if (va === null || va < minVA) return null;
  const pf = Math.abs(watts) / va;
  const clamped = Math.max(0, Math.min(1, pf));
  return Math.round(clamped * 100) / 100;
}

export interface BatteryCapacitySample {
  timestamp: string;
  batteryVolts?: number;
  batteryAmps?: number;
  batterySoC?: number;
  extra?: Record<string, any>;
}

export interface BatteryCapacityEstimate {
  estimatedAh: number | null;
  estimatedKwh: number | null;
  sohPct: number | null;
  cyclesAnalyzed: number;
  observedAhSwung: number;
  runtimeHours: number | null;
  confidence: 'high' | 'medium' | 'low' | 'learning';
}

/**
 * Estimate real-world usable battery bank capacity (Ah / kWh) and SoH (%)
 * using Coulomb counting (trapezoidal integration of batteryAmps over time)
 * paired with SoC deltas across continuous charge/discharge segments.
 */
export function estimateBatteryCapacity(
  logs: BatteryCapacitySample[],
  options: { ratedAh?: number; nominalVolts?: number; minDeltaSoC?: number; peukert?: number } = {}
): BatteryCapacityEstimate {
  const ratedAh = options.ratedAh && options.ratedAh > 0 ? options.ratedAh : 100;
  const nominalVolts = options.nominalVolts && options.nominalVolts > 0 ? options.nominalVolts : 24;
  const minDeltaSoC = options.minDeltaSoC && options.minDeltaSoC > 0 ? options.minDeltaSoC : 15;
  const peukert = options.peukert && options.peukert >= 1 ? options.peukert : 1.03;

  const valid = logs
    .map((l) => {
      const ts = new Date(l.timestamp).getTime();
      const amps = typeof l.extra?.batteryAmps === 'number' ? l.extra.batteryAmps : l.batteryAmps;
      const volts = typeof l.extra?.batteryVolts === 'number' ? l.extra.batteryVolts : l.batteryVolts;
      const soc = l.batterySoC;
      return { ts, amps, volts, soc };
    })
    .filter((s) => Number.isFinite(s.ts) && typeof s.amps === 'number' && Number.isFinite(s.amps))
    .sort((a, b) => a.ts - b.ts);

  if (valid.length === 0) {
    return {
      estimatedAh: null,
      estimatedKwh: null,
      sohPct: null,
      cyclesAnalyzed: 0,
      observedAhSwung: 0,
      runtimeHours: null,
      confidence: 'learning',
    };
  }

  const MAX_GAP_MS = 10 * 60 * 1000; // 10 minutes
  const cycleEstimates: number[] = [];
  let totalObservedAh = 0;

  let segAh = 0;
  let segStartSoC: number | null = typeof valid[0].soc === 'number' && Number.isFinite(valid[0].soc) ? valid[0].soc : null;

  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1];
    const curr = valid[i];
    const dtMs = curr.ts - prev.ts;
    if (dtMs <= 0 || dtMs > MAX_GAP_MS) {
      segAh = 0;
      segStartSoC = typeof curr.soc === 'number' && Number.isFinite(curr.soc) ? curr.soc : null;
      continue;
    }

    const dtHours = dtMs / 3_600_000;
    const avgAmps = ((prev.amps as number) + (curr.amps as number)) / 2;
    const dAh = avgAmps * dtHours;
    segAh += dAh;
    totalObservedAh += Math.abs(dAh);

    if (typeof curr.soc === 'number' && Number.isFinite(curr.soc)) {
      if (segStartSoC === null) {
        segStartSoC = curr.soc;
        segAh = 0;
      } else {
        const deltaSoC = curr.soc - segStartSoC;
        if (Math.abs(deltaSoC) >= minDeltaSoC && Math.abs(segAh) >= 0.5) {
          // App convention: negative amps = charging (SoC rises), positive amps = discharging (SoC falls).
          // Accept consistent direction (segAh and deltaSoC have opposite signs) or fallback magnitude.
          const estAh = Math.abs(segAh) / (Math.abs(deltaSoC) / 100);
          if (estAh >= 5 && estAh <= 5000) {
            cycleEstimates.push(estAh);
          }
          segStartSoC = curr.soc;
          segAh = 0;
        }
      }
    }
  }

  let estimatedAh: number | null = null;
  if (cycleEstimates.length > 0) {
    const recent = cycleEstimates.slice(-10).sort((a, b) => a - b);
    const mid = Math.floor(recent.length / 2);
    const median = recent.length % 2 === 0 ? (recent[mid - 1] + recent[mid]) / 2 : recent[mid];
    estimatedAh = Math.round(median * 10) / 10;
  }

  const estimatedKwh = estimatedAh !== null ? Math.round(((estimatedAh * nominalVolts) / 1000) * 100) / 100 : null;
  const sohPct = estimatedAh !== null ? Math.round((estimatedAh / ratedAh) * 1000) / 10 : null;

  // Estimate remaining runtime when actively discharging (batteryAmps > 0.2A)
  const latest = valid[valid.length - 1];
  let runtimeHours: number | null = null;
  if (
    typeof latest.amps === 'number' &&
    latest.amps > 0.2 &&
    typeof latest.soc === 'number' &&
    Number.isFinite(latest.soc) &&
    latest.soc > 0
  ) {
    const effectiveAh = estimatedAh ?? ratedAh;
    const remainingAh = effectiveAh * (latest.soc / 100);
    // Peukert-adjusted runtime relative to C/20 reference rate
    const refAmps = effectiveAh / 20;
    const rawHours = remainingAh / latest.amps;
    const peukertFactor = latest.amps > refAmps ? Math.pow(refAmps / latest.amps, peukert - 1) : 1;
    runtimeHours = Math.round(rawHours * peukertFactor * 10) / 10;
  }

  const confidence: BatteryCapacityEstimate['confidence'] =
    cycleEstimates.length >= 5
      ? 'high'
      : cycleEstimates.length >= 2
      ? 'medium'
      : cycleEstimates.length === 1
      ? 'low'
      : 'learning';

  return {
    estimatedAh,
    estimatedKwh,
    sohPct,
    cyclesAnalyzed: cycleEstimates.length,
    observedAhSwung: Math.round(totalObservedAh * 100) / 100,
    runtimeHours,
    confidence,
  };
}
