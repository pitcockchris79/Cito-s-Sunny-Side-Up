import React from 'react';
import { LogEntry } from '../types';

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
}

const num = (v: any, unit: string, digits = 1): string => {
  if (v === undefined || v === null || typeof v !== 'number' || !isFinite(v)) return '--';
  return `${v.toFixed(digits)}${unit}`;
};

const current = (v: any): string => {
  if (v === undefined || v === null || typeof v !== 'number' || !isFinite(v)) return '--';
  if (Math.abs(v) < 0.2) return 'IDLE';
  return `${v < 0 ? 'CHARGING' : 'DISCHARGING'} ${Math.abs(v).toFixed(1)} A`;
};

const Row: React.FC<{ label: string; value: string; accent?: string }> = ({ label, value, accent }) => (
  <div className="flex justify-between items-center text-[10px] py-0.5 border-b border-slate-800/40 last:border-0">
    <span className="uppercase text-slate-500 tracking-wider">{label}</span>
    <span className={`font-mono font-bold ${accent || (value === '--' ? 'text-slate-600' : 'text-slate-200')}`}>{value}</span>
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

export const TelemetryBreakdown: React.FC<Props> = ({ log }) => {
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

  const invWatts = extra.inverterStageWatts ?? log.inverterWatts;
  const invAmps = extra.inverterStageAmps ?? log.inverterAmps;
  const invVolts = extra.inverterVolts ?? log.inverterVolts;
  const apparentVA = extra.acVa ?? (invVolts > 0 && invAmps > 0 ? invVolts * invAmps : undefined);
  const powerFactor =
    apparentVA && apparentVA > 1 && invWatts !== undefined
      ? Math.min(1.0, Math.max(0.0, invWatts / apparentVA))
      : undefined;

  const pvWatts = extra.pvWatts ?? log.solarWatts;
  const pvAmps = extra.pvAmps ?? log.solarAmps;
  const pvVolts = extra.pvVolts ?? log.solarVolts;

  const battVolts = extra.batteryVolts ?? log.batteryVolts;
  const battAmps = extra.batteryAmps ?? log.batteryAmps;

  const pvToBattVolts = extra.pvToBatteryVolts ?? (pvWatts > 0 && battVolts ? battVolts : undefined);
  const pvToBattWatts = extra.pvToBatteryWatts ?? (pvWatts !== undefined ? pvWatts : undefined);
  const pvToBattAmps = extra.pvToBatteryAmps ?? (pvWatts > 0 && battVolts > 0 ? pvWatts / battVolts : (pvWatts === 0 ? 0 : undefined));

  const modeLabel = typeof extra.mode === 'string' ? extra.mode : (bypass ? 'MAINS BYPASS' : 'UNKNOWN');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
      <Panel title="Mains AC" tag="GRID SIDE" accent="bg-amber-500/10 text-amber-400 border-amber-500/20">
        <Row label="OUTPUT WATTS" value={num(mainsWatts, ' W', 0)} />
        <Row label="OUTPUT AMPS" value={num(mainsAmps, ' A', 2)} />
        <Row label="OUTPUT VOLTS" value={num(mainsVolts, ' V', 1)} />
        <Row label="GRID FREQ" value={num(extra.gridFreq ?? log.gridFreq, ' Hz', 2)} />
        <Row label="AC CHARGE CURRENT" value={num(extra.acChargeAmps, ' A', 2)} />
        <Row label="MAINS KWH" value={num(extra.acMainsKwh, ' kWh', 3)} />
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
        <Row label="APPARENT POWER" value={num(apparentVA, ' VA', 0)} />
        <Row label="POWER FACTOR" value={num(powerFactor, '', 2)} />
        <Row label="AMPS" value={num(invAmps, ' A', 2)} />
        <Row label="AC FREQ" value={num(extra.acFreq, ' Hz', 2)} />
        <Row label="LOAD" value={num(extra.loadPct, ' %', 0)} />
        <Row label="DC BUS VOLTS" value={num(extra.busVolts, ' V', 1)} />
        <Row label="HEATSINK TEMP" value={num(extra.heatsinkTempC ?? log.panelTemp, ' °C', 1)} />
        <Row label="OVERALL AC KWH" value={num(extra.acTotalKwh, ' kWh', 3)} />
      </Panel>

      <Panel title="PV Array" tag="DC INPUT" accent="bg-yellow-500/10 text-yellow-500 border-yellow-500/20">
        <Row label="WATTS IN" value={num(pvWatts, ' W', 0)} />
        <Row label="AMPS IN" value={num(pvAmps, ' A', 2)} />
        <Row label="VOLTS IN" value={num(pvVolts, ' V', 1)} />
        <Row label="WATTS TO BATTERY" value={num(pvToBattWatts, ' W', 0)} />
        <Row label="AMPS TO BATTERY" value={num(pvToBattAmps, ' A', 2)} />
        <Row label="VOLTS TO BATTERY" value={num(pvToBattVolts, ' V', 1)} />
        <Row label="PV INPUT KWH" value={num(extra.pvKwh, ' kWh', 3)} />
      </Panel>

      <Panel title="Battery" tag="STORAGE" accent="bg-slate-500/10 text-slate-300 border-slate-500/20">
        <Row label="VOLTAGE" value={num(battVolts, ' V', 1)} />
        <Row label="CURRENT" value={current(battAmps)} />
        <Row label="STATE OF CHARGE" value={num(log.batterySoC, ' %', 0)} />
        <Row label="BATTERY USED KWH" value={num(extra.batteryUsedKwh, ' kWh', 3)} />
        <Row label="CHARGE CURRENT" value={current(extra.batteryChargeAmps ?? battAmps)} />
      </Panel>
    </div>
  );
};
