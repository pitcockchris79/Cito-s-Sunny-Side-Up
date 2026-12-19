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
  timestamp?: string;
  solarWatts: number;
  inverterWatts: number;
  efficiency: number;
  lossWatts: number;
  solarAmps: number;
  inverterAmps: number;
  extra?: Record<string, any>;
}

export interface AggregateStats {
  totalLogs: number;
  avgSolarWatts: number;
  avgInverterWatts: number;
  avgEfficiency: number;
  /** Energy-weighted conversion efficiency across active inverting intervals only (0..98%). */
  activeAvgEfficiency: number;
  /** Time-weighted average DC solar watts (immune to mixed 5s / 5m rollup cadences). */
  timeWeightedSolarWatts: number;
  /** Time-weighted average AC inverter watts. */
  timeWeightedInverterWatts: number;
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
  /** Legacy sum of instantaneous lossWatts across samples (prefer totalLossKWh). */
  totalLossWatts: number;
  /** Time-integrated conversion loss energy in kWh. */
  totalLossKWh: number;
}

const EMPTY_STATS: AggregateStats = {
  totalLogs: 0,
  avgSolarWatts: 0,
  avgInverterWatts: 0,
  avgEfficiency: 0,
  activeAvgEfficiency: 0,
  timeWeightedSolarWatts: 0,
  timeWeightedInverterWatts: 0,
  peakSolarWatts: 0,
  peakInverterWatts: 0,
  peakReverseInverterWatts: 0,
  peakSolarAmps: 0,
  peakInverterAmps: 0,
  peakReverseInverterAmps: 0,
  totalLossWatts: 0,
  totalLossKWh: 0,
};

export function isMainsBypass(log: { extra?: Record<string, any> } | null | undefined): boolean {
  const ex = log?.extra;
  if (!ex || typeof ex !== 'object') return false;
  return ex.mainsBypass === true || String(ex.mode || '').toUpperCase().includes('BYPASS');
}

/**
 * Unified trapezoidal energy integrator (W -> kWh) with strict disconnect gap dropping.
 */
export function integrateEnergyKWh<T extends { timestamp: string }>(
  logs: T[],
  valueFn: (log: T) => number,
  maxGapHours = 1
): number {
  if (logs.length < 2) return 0;
  const sorted = [...logs].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  let sum = 0;
  for (let i = 1; i < sorted.length; i++) {
    const t0 = new Date(sorted[i - 1].timestamp).getTime();
    const t1 = new Date(sorted[i].timestamp).getTime();
    if (!Number.isFinite(t0) || !Number.isFinite(t1)) continue;
    const hours = (t1 - t0) / 3_600_000;
    if (hours <= 0 || hours > maxGapHours) continue;
    const v0 = Math.max(0, Number(valueFn(sorted[i - 1])) || 0);
    const v1 = Math.max(0, Number(valueFn(sorted[i])) || 0);
    sum += (((v0 + v1) / 2) * hours) / 1000;
  }
  return Math.round(sum * 1000) / 1000;
}

export interface EnergyBreakdown {
  /** AC energy delivered while actively inverting (solar + battery, excludes utility bypass). */
  solarAcKWh: number;
  /** Utility grid pass-through energy delivered during MAINS BYPASS. */
  bypassGridKWh: number;
  /** Total AC output energy (solarAcKWh + bypassGridKWh). */
  totalAcKWh: number;
  /** Raw DC solar harvest energy. */
  pvKWh: number;
  /** Time-integrated inverter conversion loss energy. */
  lossKWh: number;
}

export function energyBreakdown<
  T extends { timestamp: string; solarWatts: number; inverterWatts: number; lossWatts?: number; extra?: Record<string, any> }
>(logs: T[], maxGapHours = 1): EnergyBreakdown {
  if (logs.length < 2) {
    return { solarAcKWh: 0, bypassGridKWh: 0, totalAcKWh: 0, pvKWh: 0, lossKWh: 0 };
  }
  const solarAcKWh = integrateEnergyKWh(logs, (l) => (isMainsBypass(l) ? 0 : l.inverterWatts), maxGapHours);
  const bypassGridKWh = integrateEnergyKWh(logs, (l) => (isMainsBypass(l) ? l.inverterWatts : 0), maxGapHours);
  const totalAcKWh = Math.round((solarAcKWh + bypassGridKWh) * 1000) / 1000;
  const pvKWh = integrateEnergyKWh(logs, (l) => l.solarWatts, maxGapHours);
  const lossKWh = integrateEnergyKWh(logs, (l) => (isMainsBypass(l) ? 0 : (l.lossWatts ?? 0)), maxGapHours);
  return { solarAcKWh, bypassGridKWh, totalAcKWh, pvKWh, lossKWh };
}

/**
 * Aggregate dashboard stats over a sequence of logs.
 * Mirrors the useMemo block in App.tsx and adds time-weighted / energy-weighted metrics.
 */
export function aggregateStats<T extends StatsLog>(logs: T[]): AggregateStats {
  if (logs.length === 0) return { ...EMPTY_STATS };

  let totalInput = 0;
  let totalOutput = 0;
  let totalEff = 0;
  let activeAcSum = 0;
  let activeInSum = 0;
  let activeEffSum = 0;
  let activeEffCount = 0;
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
    if (!isMainsBypass(log) && log.inverterWatts >= 18 && log.efficiency > 0 && log.efficiency <= 98) {
      activeEffSum += log.efficiency;
      activeEffCount++;
      activeAcSum += Math.max(0, log.inverterWatts);
      activeInSum += Math.max(0, log.inverterWatts) + Math.max(0, log.lossWatts || 0);
    }
    if (log.solarWatts > peakDC) peakDC = log.solarWatts;
    if (log.inverterWatts > peakAC) peakAC = log.inverterWatts;
    if (log.inverterWatts < peakReverseAC) peakReverseAC = log.inverterWatts;
    if (log.solarAmps > peakDCAmps) peakDCAmps = log.solarAmps;
    if (log.inverterAmps > peakACAmps) peakACAmps = log.inverterAmps;
    if (log.inverterAmps < peakReverseACAmps) peakReverseACAmps = log.inverterAmps;
    totalLoss += log.lossWatts;
  }

  // Time-weighted averages & loss energy when timestamps are present
  let timeWeightedSolarWatts = Math.round(totalInput / logs.length);
  let timeWeightedInverterWatts = Math.round(totalOutput / logs.length);
  let totalLossKWh = 0;
  const timedLogs = logs.filter((l): l is T & { timestamp: string } => typeof l.timestamp === 'string' && l.timestamp.length > 0);
  if (timedLogs.length >= 2) {
    const sorted = [...timedLogs].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    let totalHours = 0;
    let pvWh = 0;
    let acWh = 0;
    let lossWh = 0;
    let eOutWh = 0;
    let eInWh = 0;
    for (let i = 1; i < sorted.length; i++) {
      const t0 = new Date(sorted[i - 1].timestamp).getTime();
      const t1 = new Date(sorted[i].timestamp).getTime();
      const dtH = (t1 - t0) / 3_600_000;
      if (!Number.isFinite(dtH) || dtH <= 0 || dtH > 1) continue;
      totalHours += dtH;
      pvWh += ((Math.max(0, sorted[i - 1].solarWatts) + Math.max(0, sorted[i].solarWatts)) / 2) * dtH;
      acWh += ((Math.max(0, sorted[i - 1].inverterWatts) + Math.max(0, sorted[i].inverterWatts)) / 2) * dtH;
      const l0 = isMainsBypass(sorted[i - 1]) ? 0 : Math.max(0, sorted[i - 1].lossWatts || 0);
      const l1 = isMainsBypass(sorted[i]) ? 0 : Math.max(0, sorted[i].lossWatts || 0);
      lossWh += ((l0 + l1) / 2) * dtH;
      if (!isMainsBypass(sorted[i]) && sorted[i].inverterWatts >= 18 && sorted[i].efficiency > 0 && sorted[i].efficiency <= 98) {
        const o0 = Math.max(0, sorted[i - 1].inverterWatts);
        const o1 = Math.max(0, sorted[i].inverterWatts);
        eOutWh += ((o0 + o1) / 2) * dtH;
        eInWh += ((o0 + l0 + o1 + l1) / 2) * dtH;
      }
    }
    if (totalHours > 0) {
      timeWeightedSolarWatts = Math.round(pvWh / totalHours);
      timeWeightedInverterWatts = Math.round(acWh / totalHours);
      totalLossKWh = Math.round((lossWh / 1000) * 1000) / 1000;
    }
    if (eInWh > 0) {
      activeAcSum = eOutWh;
      activeInSum = eInWh;
    }
  }

  const activeAvgEfficiency =
    activeInSum > 0
      ? Math.round(Math.min(98, (activeAcSum / activeInSum) * 100) * 10) / 10
      : activeEffCount > 0
      ? Math.round((activeEffSum / activeEffCount) * 10) / 10
      : 0;

  return {
    totalLogs: logs.length,
    avgSolarWatts: Math.round(totalInput / logs.length),
    avgInverterWatts: Math.round(totalOutput / logs.length),
    avgEfficiency: Math.round((totalEff / logs.length) * 10) / 10,
    activeAvgEfficiency,
    timeWeightedSolarWatts,
    timeWeightedInverterWatts,
    peakSolarWatts: peakDC,
    peakInverterWatts: peakAC,
    peakReverseInverterWatts: peakReverseAC,
    peakSolarAmps: peakDCAmps,
    peakInverterAmps: peakACAmps,
    peakReverseInverterAmps: peakReverseACAmps,
    totalLossWatts: totalLoss,
    totalLossKWh,
  };
}

/**
 * Trapezoidal integration of inverter AC power over time → kWh.
 * - 1 sample: assume 1h of operation, yields (inverterWatts * 1 / 1000)
 * - n samples: sum (avgWatts * hoursBetween) / 1000 across adjacent samples
 * - gaps >= maxGapHours (default 24h) are dropped
 */
export function totalKWh(
  logs: { timestamp: string; inverterWatts: number; extra?: Record<string, any> }[],
  opts?: { maxGapHours?: number; excludeBypass?: boolean }
): number {
  const maxGapHours = opts?.maxGapHours ?? 24;
  const excludeBypass = opts?.excludeBypass ?? false;
  if (logs.length === 0) return 0;
  if (logs.length === 1) {
    if (excludeBypass && isMainsBypass(logs[0])) return 0;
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
    if (hours <= 0 || hours >= maxGapHours) continue;
    const prevW = excludeBypass && isMainsBypass(prev) ? 0 : Math.max(0, prev.inverterWatts);
    const currW = excludeBypass && isMainsBypass(curr) ? 0 : Math.max(0, curr.inverterWatts);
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

export interface BatteryChemistryProfile {
  peukert: number;
  reserveSocPct: number;
  cRateDivisor: number;
  coulombicEff: number;
}

export function getBatteryChemistryProfile(batteryType?: string): BatteryChemistryProfile {
  const t = String(batteryType || '').toLowerCase();
  if (t.includes('lifepo4') || t.includes('lfp') || t.includes('lithium')) {
    return { peukert: 1.02, reserveSocPct: 10, cRateDivisor: 5, coulombicEff: 0.99 };
  }
  if (t.includes('agm') || t.includes('gel')) {
    return { peukert: 1.15, reserveSocPct: 50, cRateDivisor: 20, coulombicEff: 0.92 };
  }
  if (t.includes('flooded') || t.includes('lead') || t.includes('fla')) {
    return { peukert: 1.25, reserveSocPct: 50, cRateDivisor: 20, coulombicEff: 0.88 };
  }
  return { peukert: 1.03, reserveSocPct: 10, cRateDivisor: 20, coulombicEff: 0.95 };
}

export interface BatteryCapacityEstimate {
  estimatedAh: number | null;
  estimatedKwh: number | null;
  sohPct: number | null;
  cyclesAnalyzed: number;
  observedAhSwung: number;
  runtimeHours: number | null;
  /** Estimated hours to 100% SoC when actively charging (accounts for CC->CV taper above 85%). */
  chargeEtaHours: number | null;
  /** Online-estimated DC bank internal resistance (mΩ) from step-load ΔV/ΔI edges. */
  internalResistanceMohm: number | null;
  /** IR-compensated open-circuit voltage estimate: V_batt + I_batt * R_int. */
  irCompensatedVolts: number | null;
  confidence: 'high' | 'medium' | 'low' | 'learning';
}

/**
 * Estimate real-world usable battery bank capacity (Ah / kWh), SoH (%),
 * online internal resistance (mΩ), chemistry-aware Peukert runtime (to usable reserve),
 * and Charge ETA using trapezoidal Coulomb counting over monotonic segments.
 */
export function estimateBatteryCapacity(
  logs: BatteryCapacitySample[],
  options: {
    ratedAh?: number;
    nominalVolts?: number;
    minDeltaSoC?: number;
    peukert?: number;
    batteryType?: string;
    reserveSocPct?: number;
  } = {}
): BatteryCapacityEstimate {
  const ratedAh = options.ratedAh && options.ratedAh > 0 ? options.ratedAh : 100;
  const nominalVolts = options.nominalVolts && options.nominalVolts > 0 ? options.nominalVolts : 24;
  const minDeltaSoC = options.minDeltaSoC && options.minDeltaSoC > 0 ? options.minDeltaSoC : 15;
  const chem = getBatteryChemistryProfile(options.batteryType);
  const peukert = options.peukert && options.peukert >= 1 ? options.peukert : chem.peukert;
  const reserveSocPct =
    typeof options.reserveSocPct === 'number' && options.reserveSocPct >= 0 && options.reserveSocPct < 90
      ? options.reserveSocPct
      : chem.reserveSocPct;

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
      chargeEtaHours: null,
      internalResistanceMohm: null,
      irCompensatedVolts: null,
      confidence: 'learning',
    };
  }

  const MAX_GAP_MS = 10 * 60 * 1000; // 10 minutes
  const cycleEstimates: number[] = [];
  const rIntSamplesMohm: number[] = [];
  let totalObservedAh = 0;

  let segAh = 0;
  let segDir: -1 | 0 | 1 = 0;
  let segStartSoC: number | null = typeof valid[0].soc === 'number' && Number.isFinite(valid[0].soc) ? valid[0].soc : null;

  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1];
    const curr = valid[i];
    const dtMs = curr.ts - prev.ts;
    if (dtMs <= 0 || dtMs > MAX_GAP_MS) {
      segAh = 0;
      segDir = 0;
      segStartSoC = typeof curr.soc === 'number' && Number.isFinite(curr.soc) ? curr.soc : null;
      continue;
    }

    // Online Internal Resistance (R_int = -ΔV / ΔI) across rapid step-load edges
    if (
      dtMs <= 30_000 &&
      typeof prev.volts === 'number' &&
      typeof curr.volts === 'number' &&
      Number.isFinite(prev.volts) &&
      Number.isFinite(curr.volts)
    ) {
      const dI = (curr.amps as number) - (prev.amps as number);
      const dV = curr.volts - prev.volts;
      if (Math.abs(dI) >= 8 && dV * dI < 0) {
        const rMohm = (-dV / dI) * 1000;
        if (rMohm >= 1 && rMohm <= 500) {
          rIntSamplesMohm.push(rMohm);
        }
      }
    }

    const dtHours = dtMs / 3_600_000;
    const avgAmps = ((prev.amps as number) + (curr.amps as number)) / 2;
    const curDir: -1 | 0 | 1 = avgAmps > 0.5 ? 1 : avgAmps < -0.5 ? -1 : 0;

    // Reset monotonic segment if current reverses direction beyond deadband
    if (curDir !== 0 && segDir !== 0 && curDir !== segDir) {
      segAh = 0;
      segDir = curDir;
      segStartSoC = typeof prev.soc === 'number' && Number.isFinite(prev.soc) ? prev.soc : null;
    } else if (curDir !== 0 && segDir === 0) {
      segDir = curDir;
    }

    const dAh = avgAmps * dtHours;
    segAh += dAh;
    totalObservedAh += Math.abs(dAh);

    if (typeof curr.soc === 'number' && Number.isFinite(curr.soc)) {
      if (segStartSoC === null) {
        segStartSoC = curr.soc;
        segAh = 0;
      } else {
        const deltaSoC = curr.soc - segStartSoC;
        const minSegAh = Math.max(0.5, ratedAh * 0.1);
        const minValidAh = Math.max(5, ratedAh * 0.25);
        const maxValidAh = Math.min(5000, ratedAh * 2.0);
        // Enforce sign consistency & minimum Ah swing (>= 10% of rated bank) so brief
        // voltage-lookup SoC jumps cannot produce bogus 10–15 Ah capacity estimates.
        if (Math.abs(deltaSoC) >= minDeltaSoC && Math.abs(segAh) >= minSegAh && segAh * deltaSoC < 0) {
          const estAh = Math.abs(segAh) / (Math.abs(deltaSoC) / 100);
          if (estAh >= minValidAh && estAh <= maxValidAh) {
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

  let internalResistanceMohm: number | null = null;
  if (rIntSamplesMohm.length > 0) {
    const recentR = rIntSamplesMohm.slice(-20).sort((a, b) => a - b);
    const mid = Math.floor(recentR.length / 2);
    const medR = recentR.length % 2 === 0 ? (recentR[mid - 1] + recentR[mid]) / 2 : recentR[mid];
    internalResistanceMohm = Math.round(medR * 10) / 10;
  }

  const estimatedKwh = estimatedAh !== null ? Math.round(((estimatedAh * nominalVolts) / 1000) * 100) / 100 : null;
  const sohPct = estimatedAh !== null ? Math.round((estimatedAh / ratedAh) * 1000) / 10 : null;

  // Compute 5-minute EWMA current so brief compressor/microwave surges don't destabilize runtime/ETA
  const latest = valid[valid.length - 1];
  const recentWindow = valid.filter((s) => latest.ts - s.ts <= 5 * 60 * 1000);
  let ewmaAmps = latest.amps as number;
  if (recentWindow.length > 1) {
    ewmaAmps = recentWindow[0].amps as number;
    const alpha = 0.25;
    for (let i = 1; i < recentWindow.length; i++) {
      ewmaAmps = alpha * (recentWindow[i].amps as number) + (1 - alpha) * ewmaAmps;
    }
  }

  const irCompensatedVolts =
    internalResistanceMohm !== null && typeof latest.volts === 'number' && Number.isFinite(latest.volts)
      ? Math.round((latest.volts + (latest.amps as number) * (internalResistanceMohm / 1000)) * 100) / 100
      : null;

  const confidence: BatteryCapacityEstimate['confidence'] =
    cycleEstimates.length >= 5
      ? 'high'
      : cycleEstimates.length >= 2
      ? 'medium'
      : cycleEstimates.length === 1
      ? 'low'
      : 'learning';

  // Only override ratedAh for runtime/ETA once capacity estimate reaches high confidence
  const effectiveAh = confidence === 'high' && estimatedAh !== null ? estimatedAh : ratedAh;
  let runtimeHours: number | null = null;
  let chargeEtaHours: number | null = null;

  if (typeof latest.soc === 'number' && Number.isFinite(latest.soc)) {
    if (ewmaAmps > 0.2 && latest.soc > reserveSocPct) {
      const usableAh = effectiveAh * ((latest.soc - reserveSocPct) / 100);
      const refAmps = effectiveAh / chem.cRateDivisor;
      const rawHours = usableAh / ewmaAmps;
      const peukertFactor = ewmaAmps > refAmps ? Math.pow(refAmps / ewmaAmps, peukert - 1) : 1;
      runtimeHours = Math.round(rawHours * peukertFactor * 10) / 10;
    } else if (ewmaAmps < -0.2 && latest.soc < 99.5) {
      const chargeAmps = Math.abs(ewmaAmps);
      const bulkEnd = Math.min(85, Math.max(latest.soc, 85));
      const bulkPct = Math.max(0, bulkEnd - latest.soc);
      const cvPct = Math.max(0, 100 - Math.max(latest.soc, 85));
      const effNeededAh = (effectiveAh * ((bulkPct + cvPct * 1.35) / 100)) / chem.coulombicEff;
      chargeEtaHours = Math.round((effNeededAh / chargeAmps) * 10) / 10;
    }
  }

  return {
    estimatedAh,
    estimatedKwh,
    sohPct,
    cyclesAnalyzed: cycleEstimates.length,
    observedAhSwung: Math.round(totalObservedAh * 100) / 100,
    runtimeHours,
    chargeEtaHours,
    internalResistanceMohm,
    irCompensatedVolts,
    confidence,
  };
}

/**
 * Largest-Triangle-Three-Buckets (LTTB) downsampling for time-series charts.
 * Preserves first & last points and visually significant peaks/sags without aliasing.
 */
export function lttbDownsample<T>(
  data: T[],
  threshold: number,
  xFn: (item: T, index: number) => number,
  yFn: (item: T, index: number) => number
): T[] {
  const len = data.length;
  if (threshold >= len || threshold <= 2) return data.slice();

  const sampled: T[] = new Array(threshold);
  const every = (len - 2) / (threshold - 2);

  let a = 0;
  sampled[0] = data[0];

  for (let i = 0; i < threshold - 2; i++) {
    const avgRangeStart = Math.floor((i + 1) * every) + 1;
    const avgRangeEnd = Math.min(len, Math.floor((i + 2) * every) + 1);
    const avgRangeLen = Math.max(1, avgRangeEnd - avgRangeStart);

    let avgX = 0;
    let avgY = 0;
    for (let j = avgRangeStart; j < avgRangeEnd; j++) {
      avgX += xFn(data[j], j);
      avgY += yFn(data[j], j);
    }
    avgX /= avgRangeLen;
    avgY /= avgRangeLen;

    const rangeOffs = Math.floor(i * every) + 1;
    const rangeTo = Math.min(len - 1, Math.floor((i + 1) * every) + 1);
    const pointAX = xFn(data[a], a);
    const pointAY = yFn(data[a], a);

    let maxArea = -1;
    let nextA = rangeOffs;
    for (let j = rangeOffs; j < rangeTo; j++) {
      const area = Math.abs(
        (pointAX - avgX) * (yFn(data[j], j) - pointAY) -
        (pointAX - xFn(data[j], j)) * (avgY - pointAY)
      ) * 0.5;
      if (area > maxArea) {
        maxArea = area;
        nextA = j;
      }
    }

    sampled[i + 1] = data[nextA];
    a = nextA;
  }

  sampled[threshold - 1] = data[len - 1];
  return sampled;
}
