/**
 * Sunny Side Up — Ingestion Guardrails & Telemetry Normalization Layer
 *
 * Applied to every telemetry row entering POST /api/logs before SQLite storage:
 *  1. Modbus Polling / Mode-Shift Deadband Guardrail:
 *     - Drops corrupted partial reads (acW > 20 with acV < 10 and battA ~ 0).
 *     - Smooths transient shunt blind-spots during mode shifts (acW > 20, !mainsBypass,
 *       pvW < acW * 0.5, |battA| < 0.25) and clamps/nullifies impossible efficiency (> 95.5% or < 18W).
 *  2. Consumer-Intuitive Battery Sign Normalization:
 *     - Maps raw negative battA (charging) -> positive extra.batteryDisplayAmps (+A)
 *       and discharging -> negative extra.batteryDisplayAmps (-A) with explicit extra.batteryFlowState.
 *  3. PV Voltage Contextualization:
 *     - Tags pvV > 5V with pvA == 0 & pvW == 0 as "Standby (Voc)" so overcast/dawn open-circuit
 *       voltage never confuses homeowners.
 */

export interface SanitizeResult {
  action: 'keep' | 'drop';
  reason?: string;
  entry?: Record<string, any>;
}

export interface SocState {
  soc: number;
  tsMs: number;
  /** Optional configured bank capacity (Ah) to enable Coulomb-counting + OCV-anchor hybrid SoC. */
  capacityAh?: number;
  /** Optional Coulombic efficiency (0.85..1.0, default 0.96). */
  coulombicEff?: number;
}

const DEADBAND_AMPS = 0.2;
const TRANSIENT_BATT_DEADBAND = 0.25;
const MIN_ACTIVE_AC_WATTS = 18;
const MAX_PHYSICAL_EFFICIENCY = 95.5;
const MIN_VALID_TIMESTAMP_MS = Date.UTC(2024, 0, 1);
const MAX_SOC_SLEW_PCT_PER_MIN = 2.0; // ±10% per 5 minutes
const SOC_SMOOTH_MAX_GAP_MIN = 30;
const SOC_HOLD_MAX_GAP_MIN = 10;

export function sanitizeIngestedLog(
  raw: Record<string, any>,
  mappedWeather?: string,
  prevSocState?: SocState
): SanitizeResult {
  if (!raw || typeof raw !== 'object') {
    return { action: 'drop', reason: 'invalid_object' };
  }

  const acW = Number(raw.inverterWatts) || 0;
  const acV = Number(raw.inverterVolts) || 0;
  const pvW = Number(raw.solarWatts) || 0;
  const pvV = Number(raw.solarVolts) || 0;
  const pvA = Number(raw.solarAmps) || 0;
  const battV = Number(raw.batteryVolts) || 0;
  let battA = raw.batteryAmps !== undefined && raw.batteryAmps !== null && Number.isFinite(Number(raw.batteryAmps))
    ? Number(raw.batteryAmps)
    : undefined;
  let lossW = Number(raw.lossWatts) || 0;
  let eff = Number(raw.efficiency);
  eff = Number.isFinite(eff) ? eff : 0;

  const extra: Record<string, any> = { ...(raw.extra && typeof raw.extra === 'object' ? raw.extra : {}) };
  const mainsBypass =
    extra.mainsBypass === true ||
    String(extra.mode || '').toUpperCase().includes('BYPASS');

  // 1a. Drop impossible partial-poll rows (AC watts reported while AC volts collapsed to 0 and battA ~ 0)
  if (acW > 20 && acV < 10 && pvW === 0 && (battA === undefined || Math.abs(battA) < TRANSIENT_BATT_DEADBAND)) {
    return { action: 'drop', reason: 'modbus_partial_read_ac_volts_zero' };
  }

  // 1b. Deadband guardrail for mode-shift transient skew:
  // Actively inverting off battery (acW > 20, !mainsBypass, PV < half of AC load) yet battA ~ 0
  let transientSmoothed = false;
  if (!mainsBypass && acW > 20 && pvW < acW * 0.5 && battA !== undefined && Math.abs(battA) < TRANSIENT_BATT_DEADBAND) {
    if (battV > 10) {
      const estLoss = lossW > 0 ? lossW : Math.round(28 + 0.045 * acW);
      const deficitW = (acW + estLoss) - pvW;
      if (deficitW > 15) {
        battA = Number((deficitW / battV).toFixed(2)); // positive = raw discharging
        lossW = estLoss;
        transientSmoothed = true;
      }
    } else {
      return { action: 'drop', reason: 'mode_shift_transient_zero_batt_amps' };
    }
  }

  // 1c. Efficiency integrity gate: suppress standby/bypass/low-load (<18W) and impossible >95.5% spikes
  if (mainsBypass || acW < MIN_ACTIVE_AC_WATTS) {
    eff = 0;
    lossW = 0;
  } else if (eff > MAX_PHYSICAL_EFFICIENCY) {
    // Recompute physical loss fallback so aggregate efficiency isn't skewed upward
    const pLoss = Math.round(28 + 0.045 * acW + 0.035 * (acW * acW / 3000));
    eff = Number(Math.min(94.5, (acW / (acW + pLoss)) * 100).toFixed(1));
    lossW = pLoss;
    transientSmoothed = true;
  } else {
    eff = Math.max(0, Number(eff.toFixed(1)));
  }

  if (transientSmoothed) {
    extra.transientSmoothed = true;
  }

  // 2. Consumer-intuitive battery sign normalization:
  // Raw inverter convention: negative = charging, positive = discharging.
  // Explicit charging flags (acCharging / sccCharging / batteryChargeRate > 0.2) also confirm charging.
  const explicitChargingFlag =
    extra.acCharging === true ||
    extra.sccCharging === true ||
    String(extra.mode || '').toUpperCase().includes('CHARG');

  let batteryDisplayAmps: number | undefined;
  let batteryFlowState: 'CHARGING' | 'DISCHARGING' | 'IDLE' = 'IDLE';

  if (battA !== undefined) {
    if (Math.abs(battA) < DEADBAND_AMPS) {
      batteryDisplayAmps = 0;
      batteryFlowState = 'IDLE';
    } else if (battA < 0) {
      // Raw negative = charging -> map to positive (+) for consumer UI
      batteryDisplayAmps = Number(Math.abs(battA).toFixed(2));
      batteryFlowState = 'CHARGING';
    } else if (explicitChargingFlag && mainsBypass && battA > 0) {
      // Guard against drivers that send positive current while explicitly flagged as charging in bypass:
      // normalize both stored batteryAmps (< 0 = charging) and consumer batteryDisplayAmps (+A)
      battA = Number((-Math.abs(battA)).toFixed(2));
      batteryDisplayAmps = Number(Math.abs(battA).toFixed(2));
      batteryFlowState = 'CHARGING';
    } else {
      // Raw positive = discharging -> map to negative (-) for consumer UI
      batteryDisplayAmps = Number((-Math.abs(battA)).toFixed(2));
      batteryFlowState = 'DISCHARGING';
    }
    extra.batteryDisplayAmps = batteryDisplayAmps;
    extra.batteryFlowState = batteryFlowState;
  }

  // 3. PV Voltage contextualization (open-circuit Voc on overcast/dawn/dusk)
  if (pvW > 0 || pvA > 0.05) {
    extra.pvState = 'PRODUCING';
    extra.pvStatusLabel = 'Producing';
  } else if (pvV > 5) {
    extra.pvState = 'STANDBY_VOC';
    extra.pvStatusLabel = 'Standby (Voc)';
  } else {
    extra.pvState = 'DARK';
    extra.pvStatusLabel = 'No PV Input';
  }

  // 4. Clock sanity: an ESP32 with no internet (NTP unreachable) reports 1970-01-01. Stamp such rows with
  // server receive time so they land on today's chart and are not rolled up as >72h-old history.
  let timestamp = raw.timestamp;
  if (timestamp !== undefined && timestamp !== null) {
    const t = Date.parse(String(timestamp));
    if (!Number.isFinite(t) || t < MIN_VALID_TIMESTAMP_MS) {
      timestamp = new Date().toISOString();
      extra.clockUnsynced = true;
    }
  }

  // 5. SoC slew-rate limiter (dampens PowMr/SRNE voltage-lookup table spikes under load/bulk charge)
  const rawSocNum =
    raw.batterySoC !== undefined && raw.batterySoC !== null && Number.isFinite(Number(raw.batterySoC))
      ? Math.max(0, Math.min(100, Number(raw.batterySoC)))
      : undefined;
  let smoothedSoc = rawSocNum;

  if (rawSocNum !== undefined) {
    extra.rawBatterySoC = rawSocNum;
  }

  if (prevSocState && Number.isFinite(prevSocState.soc) && Number.isFinite(prevSocState.tsMs)) {
    const curTsMs = timestamp !== undefined && timestamp !== null ? Date.parse(String(timestamp)) : Date.now();
    if (Number.isFinite(curTsMs) && curTsMs >= prevSocState.tsMs) {
      const dtMin = (curTsMs - prevSocState.tsMs) / 60_000;
      const capAh = typeof prevSocState.capacityAh === 'number' && prevSocState.capacityAh > 0 ? prevSocState.capacityAh : undefined;
      const etaC = typeof prevSocState.coulombicEff === 'number' && prevSocState.coulombicEff > 0.5 && prevSocState.coulombicEff <= 1 ? prevSocState.coulombicEff : 0.96;

      if (capAh && battA !== undefined && dtMin > 0 && dtMin <= SOC_SMOOTH_MAX_GAP_MIN) {
        // Hybrid Coulomb-counting + OCV-anchor estimator:
        //   battA > 0 discharges SoC down, battA < 0 charges SoC up
        const dtHr = dtMin / 60;
        const effFactor = battA < 0 ? etaC : 1.0;
        const deltaSocCoulomb = (-(battA * effFactor) * dtHr / capAh) * 100;
        let predictedSoc = Math.max(0, Math.min(100, prevSocState.soc + deltaSocCoulomb));

        if (rawSocNum !== undefined) {
          const isResting = Math.abs(battA) < Math.max(0.5, 0.02 * capAh);
          const isTopAbsorb = rawSocNum >= 99 && battA <= 0 && Math.abs(battA) < Math.max(1.0, 0.05 * capAh);
          if (isTopAbsorb) {
            predictedSoc = 100;
          } else {
            // Time-based exponential OCV fusion (immune to 5s vs 5m polling cadence):
            // τ = 20 min at rest, τ = 60 min under active charge/discharge
            const tauMin = isResting ? 20 : 60;
            const alpha = 1 - Math.exp(-dtMin / tauMin);
            predictedSoc = predictedSoc * (1 - alpha) + rawSocNum * alpha;
          }
          if (Math.abs(rawSocNum - predictedSoc) > 1.0) {
            extra.socSmoothed = true;
            extra.socMethod = 'coulomb_ocv';
          }
        } else {
          extra.socHeld = true;
          extra.socMethod = 'coulomb_only';
        }
        smoothedSoc = Number(Math.max(0, Math.min(100, predictedSoc)).toFixed(1));
      } else if (rawSocNum !== undefined) {
        if (dtMin <= SOC_SMOOTH_MAX_GAP_MIN) {
          const maxDelta = Math.max(0.2, dtMin * MAX_SOC_SLEW_PCT_PER_MIN);
          const diff = rawSocNum - prevSocState.soc;
          if (Math.abs(diff) > maxDelta) {
            smoothedSoc = Number(
              Math.max(0, Math.min(100, prevSocState.soc + Math.sign(diff) * maxDelta)).toFixed(1)
            );
            extra.socSmoothed = true;
          }
        }
      } else if (dtMin <= SOC_HOLD_MAX_GAP_MIN) {
        smoothedSoc = prevSocState.soc;
        extra.socHeld = true;
      }
    }
  }

  const curW = String(raw.weather || '').toLowerCase();
  const weather = (!curW || curW === 'unknown') && mappedWeather ? mappedWeather : raw.weather;

  return {
    action: 'keep',
    entry: {
      ...raw,
      ...(timestamp !== undefined ? { timestamp } : {}),
      ...(battA !== undefined ? { batteryAmps: battA } : {}),
      ...(smoothedSoc !== undefined ? { batterySoC: smoothedSoc } : {}),
      efficiency: eff,
      lossWatts: lossW,
      weather,
      extra,
    },
  };
}
