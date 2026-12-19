import React from 'react';
import { LogEntry } from '../types';
import { apparentPowerVA, powerFactor, estimateBatteryCapacity } from '../lib/metrics';

/**
 * Full inverter telemetry breakdown.
 *
 * The inverter exposes different registers depending on how it is running
 * (mains bypass vs battery inverter vs PV charging), so every field that is
 * not currently reported renders as "--" instead of a fake zero.
 */

type Bag = Record<string, any>;

interface Props {
  log: LogEntry | null;
  logs?: LogEntry[];
}

const formatRuntime = (hours: number | null): string => {
  if (hours === null || !Number.isFinite(hours) || hours <= 0) return '--';
  if (hours >= 48) return `${(hours / 24).toFixed(1)}d`;
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

const num = (v: any, unit: string, digits = 1): string => {
  if (v === undefined || v === null || typeof v !== 'number' || !isFinite(v)) return '--';
  return `${v.toFixed(digits)}${unit}`;
};

const formatBatteryFlow = (rawAmps: any, displayAmps?: any): { text: string; accent?: string } => {
  const normalized =
    typeof displayAmps === 'number' && isFinite(displayAmps)
      ? displayAmps
      : (typeof rawAmps === 'number' && isFinite(rawAmps) ? -rawAmps : null);
  if (normalized === null) return { text: '--' };
  if (Math.abs(normalized) < 0.2) return { text: 'IDLE (0.0 A)', accent: 'text-slate-400' };
  if (normalized > 0) {
    return { text: `Battery Charging (+${normalized.toFixed(1)} A)`, accent: 'text-emerald-400' };
  }
  return { text: `Battery Discharging (-${Math.abs(normalized).toFixed(1)} A)`, accent: 'text-amber-400' };
};

const Row: React.FC<{ label: string; value: string; accent?: string; valueClass?: string }> = ({ label, value, accent, valueClass }) => (
  <div className="flex justify-between items-baseline text-xs py-1 border-b border-slate-800/40 last:border-0">
    <span className="uppercase text-slate-400 tracking-wider text-[10px] font-semibold">{label}</span>
    <span className={`font-mono font-bold ${valueClass || 'text-sm'} ${accent || (value === '--' ? 'text-slate-600' : 'text-white')}`}>{value}</span>
  </div>
);

const Panel: React.FC<{ title: string; tag: string; accent: string; children: React.ReactNode }> = ({ title, tag, accent, children }) => (
  <div className="bg-[#111318]/70 border border-slate-800/80 p-4">
    <div className="flex items-center justify-between mb-3">
      <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{title}</h3>
      <span className={`text-[8px] font-mono px-2 py-0.5 border uppercase ${accent}`}>{tag}</span>
    </div>
    {children}
  </div>
);

export const TelemetryBreakdown: React.FC<Props> = ({ log, logs = [] }) => {
  const batteryEstimate = React.useMemo(() => {
    let ratedAh = 100;
    let nominalVolts = 24;
    let batteryType: string | undefined;
    try {
      const saved = localStorage.getItem('sunny_system_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.batteryCapacityAh === 'number' && parsed.batteryCapacityAh > 0) ratedAh = parsed.batteryCapacityAh;
        if (typeof parsed.batteryNominalVolts === 'number' && parsed.batteryNominalVolts > 0) nominalVolts = parsed.batteryNominalVolts;
        if (typeof parsed.batteryType === 'string' && parsed.batteryType.trim()) batteryType = parsed.batteryType.trim();
      }
    } catch {}
    return estimateBatteryCapacity(logs, { ratedAh, nominalVolts, batteryType });
  }, [logs]);

  if (!log) {
    return (
      <div className="bg-[#111318]/50 border border-slate-800/80 p-6 text-[10px] font-mono uppercase tracking-widest text-slate-500">
        No inverter telemetry received yet - waiting for the bridge.
      </div>
    );
  }

  const extra: Bag = (log as any).extra || {};
  const bypass = extra.mainsBypass === true;

  // Where a field can come from more than one place, prefer the explicit
  // extra bag and fall back to the core fields.
  // Only VERIFIED sources get a number. The registers this unit does not
  // implement must render as "--", never as a measured zero.
  const mainsWatts = extra.mainsWatts;
  const mainsAmps = extra.mainsAmps;
  const mainsVolts = extra.mainsVolts;

  const invWatts = extra.inverterStageWatts;
  const invAmps = extra.inverterStageAmps;
  const invVolts = extra.inverterVolts;

  const pvWatts = extra.pvWatts;
  const pvAmps = extra.pvAmps;
  const pvVolts = extra.pvVolts;

  const battVolts = extra.batteryVolts ?? log.batteryVolts;
  const battAmps = extra.batteryAmps ?? log.batteryAmps;

  const modeLabel = typeof extra.mode === 'string' ? extra.mode : (bypass ? 'MAINS BYPASS' : 'UNKNOWN');

  const mainsVA = apparentPowerVA(mainsVolts, mainsAmps);
  const mainsPF = powerFactor(mainsWatts, mainsVolts, mainsAmps);
  const invVA = apparentPowerVA(invVolts, invAmps);
  const invPF = powerFactor(invWatts, invVolts, invAmps);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
      <Panel title="Mains AC" tag="GRID SIDE" accent="bg-amber-500/10 text-amber-400 border-amber-500/20">
        <Row label="OUTPUT WATTS" value={num(mainsWatts, ' W', 0)} />
        <Row label="OUTPUT AMPS" value={num(mainsAmps, ' A', 2)} />
        <Row label="OUTPUT VOLTS" value={num(mainsVolts, ' V', 1)} />
        <Row label="APPARENT POWER" value={num(mainsVA, ' VA', 0)} />
        <Row
          label="POWER FACTOR"
          value={mainsPF !== null ? mainsPF.toFixed(2) : '--'}
          accent={mainsPF !== null ? (mainsPF >= 0.85 ? 'text-emerald-400' : mainsPF >= 0.6 ? 'text-amber-400' : 'text-rose-400') : undefined}
        />
        <Row label="GRID FREQ" value={num(extra.gridFreq ?? log.gridFreq, ' Hz', 2)} />
        <Row label="AC CHARGE CURRENT" value={num(extra.acChargeAmps, ' A', 2)} />
        <Row label="BYPASS KWH" value={num(extra.acBypassKwh, ' kWh', 3)} />
        <Row label="AC CHARGE KWH" value={num(extra.acChargeKwh, ' kWh', 3)} />
        <Row label="TOTAL MAINS KWH" value={num(extra.acMainsKwh, ' kWh', 3)} />
      </Panel>

      <Panel title="Inverter" tag="CONVERSION" accent="bg-emerald-500/10 text-emerald-400 border-emerald-500/20">
        <Row
          label="STATUS"
          value={extra.inverterOn === undefined ? '--' : (extra.inverterOn ? 'ON' : 'OFF')}
          accent={extra.inverterOn === undefined ? undefined : (extra.inverterOn ? 'text-emerald-400' : 'text-amber-400')}
        />
        <Row label="MODE" value={modeLabel} />
        <Row label="OUTPUT VOLTS" value={num(invVolts, ' V', 1)} />
        <Row label="WATTS" value={num(invWatts, ' W', 0)} />
        <Row label="AMPS" value={num(invAmps, ' A', 2)} />
        <Row label="APPARENT POWER" value={num(invVA, ' VA', 0)} />
        <Row
          label="POWER FACTOR"
          value={invPF !== null ? invPF.toFixed(2) : '--'}
          accent={invPF !== null ? (invPF >= 0.85 ? 'text-emerald-400' : invPF >= 0.6 ? 'text-amber-400' : 'text-rose-400') : undefined}
        />
        <Row label="AC FREQ" value={num(extra.acFreq, ' Hz', 2)} />
        <Row label="LOAD" value={num(extra.loadPct, ' %', 0)} />
        <Row label="DC BUS VOLTS" value={num(extra.busVolts, ' V', 1)} />
        <Row label="HEATSINK TEMP" value={num(extra.heatsinkTempC ?? log.panelTemp, ' °C', 1)} />
        <Row label="OVERALL AC KWH" value={num(extra.acTotalKwh, ' kWh', 3)} />
      </Panel>

      <Panel title="PV Array" tag="DC INPUT" accent="bg-yellow-500/10 text-yellow-500 border-yellow-500/20">
        <Row label="WATTS IN" value={num(pvWatts, ' W', 0)} />
        <Row label="AMPS IN" value={num(pvAmps, ' A', 2)} />
        <Row
          label="VOLTS IN"
          value={
            typeof pvVolts === 'number' && isFinite(pvVolts) && pvVolts > 5 && (pvAmps ?? 0) === 0 && (pvWatts ?? 0) === 0
              ? `${pvVolts.toFixed(1)} V · Standby (Voc)`
              : num(pvVolts, ' V', 1)
          }
          accent={
            typeof pvVolts === 'number' && isFinite(pvVolts) && pvVolts > 5 && (pvAmps ?? 0) === 0 && (pvWatts ?? 0) === 0
              ? 'text-amber-300'
              : undefined
          }
        />
        <Row label="PV SURPLUS TO BATT" value={num(extra.pvToBatteryWatts, ' W', 0)} />
        <Row label="PV SURPLUS AMPS" value={num(extra.pvToBatteryAmps, ' A', 2)} />
        <Row label="VOLTS TO BATTERY" value={num(extra.pvToBatteryVolts, ' V', 1)} />
        <Row label="PV INPUT KWH" value={num(extra.pvKwh, ' kWh', 3)} />
      </Panel>

      <Panel title="Battery" tag="STORAGE" accent="bg-slate-500/10 text-slate-300 border-slate-500/20">
        <Row
          label="VOLTAGE"
          value={num(battVolts, ' V', 1)}
          accent={battVolts !== undefined && battVolts !== null ? 'text-yellow-400' : undefined}
          valueClass="text-lg font-extrabold"
        />
        <Row
          label="CURRENT"
          value={formatBatteryFlow(battAmps, extra.batteryDisplayAmps).text}
          accent={formatBatteryFlow(battAmps, extra.batteryDisplayAmps).accent}
        />
        <Row label="STATE OF CHARGE" value={num(log.batterySoC, ' %', 0)} />
        <Row label="BATTERY USED KWH" value={num(extra.batteryUsedKwh, ' kWh', 3)} />
        <Row
          label="CHARGE RATE"
          value={
            extra.acChargeAmps !== undefined && Number(extra.acChargeAmps) > 0
              ? `+${Number(extra.acChargeAmps).toFixed(1)} A (AC)`
              : extra.batteryChargeRate !== undefined && Number(extra.batteryChargeRate) > 0
              ? `+${Number(extra.batteryChargeRate).toFixed(1)} A`
              : '--'
          }
          accent={Number(extra.acChargeAmps || extra.batteryChargeRate || 0) > 0 ? 'text-emerald-400' : undefined}
        />
        <Row
          label="EST. BANK CAPACITY"
          value={
            batteryEstimate.estimatedAh !== null
              ? `${batteryEstimate.estimatedAh.toFixed(1)} Ah · ${batteryEstimate.estimatedKwh?.toFixed(2)} kWh`
              : `LEARNING (${batteryEstimate.observedAhSwung.toFixed(1)} Ah)`
          }
          accent={batteryEstimate.estimatedAh !== null ? 'text-sky-400' : 'text-slate-400'}
        />
        <Row
          label="EST. HEALTH (SOH)"
          value={
            batteryEstimate.sohPct !== null
              ? `${batteryEstimate.sohPct.toFixed(0)}% (${batteryEstimate.cyclesAnalyzed} cyc)`
              : '--'
          }
          accent={
            batteryEstimate.sohPct !== null
              ? batteryEstimate.sohPct >= 85
                ? 'text-emerald-400'
                : batteryEstimate.sohPct >= 70
                ? 'text-amber-400'
                : 'text-rose-400'
              : undefined
          }
        />
        <Row
          label={batteryEstimate.chargeEtaHours !== null ? 'EST. TIME TO FULL' : 'EST. RUNTIME'}
          value={
            batteryEstimate.chargeEtaHours !== null
              ? formatRuntime(batteryEstimate.chargeEtaHours)
              : formatRuntime(batteryEstimate.runtimeHours)
          }
          accent={
            batteryEstimate.chargeEtaHours !== null
              ? 'text-sky-400'
              : batteryEstimate.runtimeHours !== null
              ? 'text-emerald-400'
              : undefined
          }
        />
        {batteryEstimate.internalResistanceMohm !== null && (
          <Row
            label="EST. INTERNAL R"
            value={`${batteryEstimate.internalResistanceMohm.toFixed(1)} mΩ${batteryEstimate.irCompensatedVolts !== null ? ` (Voc ${batteryEstimate.irCompensatedVolts.toFixed(1)}V)` : ''}`}
            accent="text-slate-300"
          />
        )}
      </Panel>
    </div>
  );
};
