import React from 'react';
import { LogEntry } from '../types';
import { apparentPowerVA, powerFactor, estimateBatteryCapacity } from '../lib/metrics';
import {
  decodeChargeState,
  decodeFaultCode,
  decodeMachineState,
  parseActiveFaultCodes,
} from '../lib/powmrTelemetry';
import { AlertOctagon, CheckCircle2, SlidersHorizontal, AlertTriangle } from 'lucide-react';

/**
 * Full inverter telemetry breakdown.
 *
 * Surfaces all verified SRNE / PowMr POW-LVM3K-24V-H Modbus RTU telemetry:
 *  - Active Hardware Faults (0x0204–0x0207) with manual descriptions & remedies
 *  - Live Active Inverter Settings readback (0xE204, 0xE20F, 0xE008–0xE009, 0xE01B, 0xE022)
 *  - Mains AC, Inverter, PV Array (with Charge Stage 0x010B & Ibuck1 0x0224), and Battery panels
 *  - Internal daily/lifetime inverter energy & Ah counters (0xF02D–0xF03F) when reported
 *
 * Fields not currently reported by the unit render as "--" instead of fake zeros.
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
  <div className="flex justify-between items-baseline text-xs py-1 border-b border-slate-800/40 last:border-0 gap-2">
    <span className="uppercase text-slate-400 tracking-wider text-[10px] font-semibold">{label}</span>
    <span className={`font-mono font-bold text-right ${valueClass || 'text-sm'} ${accent || (value === '--' ? 'text-slate-600' : 'text-white')}`}>{value}</span>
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

  const mainsWatts = extra.mainsWatts;
  const mainsAmps = extra.mainsAmps;
  const mainsVolts = extra.mainsVolts;

  const invWatts = extra.inverterStageWatts ?? (bypass ? 0 : log.inverterWatts);
  const loadAmps = extra.loadAmps ?? extra.inverterStageAmps ?? log.inverterAmps;
  const invVolts = extra.inverterVolts ?? log.inverterVolts;
  const busVolts = extra.dcBusVolts ?? extra.busVolts;

  const pvWatts = extra.pvWatts ?? log.solarWatts;
  const pvAmps = extra.pvAmps ?? log.solarAmps;
  const pvVolts = extra.pvVolts ?? log.solarVolts;

  const battVolts = extra.batteryVolts ?? log.batteryVolts;
  const battAmps = extra.batteryAmps ?? log.batteryAmps;

  const modeLabel =
    typeof extra.mode === 'string' && extra.mode.trim()
      ? extra.mode
      : typeof extra.machineState === 'number'
      ? decodeMachineState(extra.machineState)
      : bypass
      ? 'MAINS BYPASS'
      : 'UNKNOWN';

  const chargeStateLabel =
    typeof extra.chargeStateLabel === 'string' && extra.chargeStateLabel.trim()
      ? extra.chargeStateLabel
      : typeof extra.chargeState === 'number'
      ? decodeChargeState(extra.chargeState)
      : null;

  const chargeStateAccent =
    extra.chargeState === 1 || extra.chargeState === 2
      ? 'text-yellow-400'
      : extra.chargeState === 4 || extra.chargeState === 8
      ? 'text-emerald-400'
      : extra.chargeState === 6
      ? 'text-sky-400'
      : 'text-slate-400';

  const dcdcTempC = extra.dcdcTempC ?? extra.mpptHeatsinkC;
  const heatsinkTempC = extra.heatsinkTempC ?? extra.inverterHeatsinkC ?? log.panelTemp;
  const transformerTempC = extra.transformerTempC;
  const ambientTempC = extra.ambientTempC;
  const batteryTempC = extra.batteryTempC;
  const pvBattChargeAmps = extra.pvBattChargeAmps;

  const activeFaultCodes = parseActiveFaultCodes(extra.faultCodes);
  const faultRegisterPolled = extra.faultCodes !== undefined || extra.faultCodeCount !== undefined;
  const activeFaultDefs = activeFaultCodes.map(decodeFaultCode);

  const hasActiveConfig =
    extra.cfgOutputPriorityCode !== undefined ||
    extra.cfgChargerPriorityCode !== undefined ||
    extra.cfgBattToUtilVolts !== undefined ||
    extra.cfgUtilToBattVolts !== undefined ||
    extra.cfgBoostVolts !== undefined;

  const solarBlockedByConfig =
    extra.cfgOutputPriorityCode === 'UTI' ||
    extra.cfgChargerPriorityCode === 'CUB' ||
    extra.cfgChargerPriorityCode === 'SNU';

  const mainsVA = extra.mainsVA ?? apparentPowerVA(mainsVolts, mainsAmps);
  const mainsPF = powerFactor(mainsWatts, mainsVolts, mainsAmps);
  const invVA = extra.apparentVA ?? apparentPowerVA(invVolts, loadAmps);
  const invPF = powerFactor(invWatts, invVolts, loadAmps);

  const isVocStandby =
    typeof pvVolts === 'number' &&
    isFinite(pvVolts) &&
    pvVolts > 5 &&
    (pvAmps ?? 0) === 0 &&
    (pvWatts ?? 0) === 0;

  return (
    <div className="space-y-4">
      {/* Active Hardware Faults Banner (0x0204–0x0207) */}
      {activeFaultDefs.length > 0 && (
        <div className="bg-rose-950/50 border border-rose-500/60 p-4 space-y-2.5 font-mono">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-rose-300 font-bold text-xs uppercase tracking-wider">
              <AlertOctagon size={16} className="text-rose-400 shrink-0" />
              ACTIVE INVERTER HARDWARE FAULT{activeFaultDefs.length > 1 ? 'S' : ''} (REG 0x0204–0x0207)
            </div>
            <span className="text-[9px] px-2 py-0.5 bg-rose-500/20 border border-rose-500/40 text-rose-200 uppercase">
              {activeFaultDefs.length} ACTIVE
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {activeFaultDefs.map((f) => (
              <div key={f.code} className="bg-[#0A0B0D]/80 border border-rose-500/30 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-rose-300">
                    [{String(f.code).padStart(2, '0')}] {f.name}
                  </span>
                  <span className={`text-[9px] px-1.5 py-0.5 border uppercase ${f.affectsOutput ? 'bg-rose-500/20 text-rose-300 border-rose-500/40' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                    {f.affectsOutput ? 'AFFECTS OUTPUT' : 'ALARM / NON-TRIP'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-200 font-sans">{f.description}</p>
                <p className="text-[10px] text-amber-300/90 font-sans">Fix: {f.remedy}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Inverter Active Settings Readback Strip + Fault Clear Indicator */}
      {(hasActiveConfig || faultRegisterPolled) && (
        <div className="bg-[#111318]/80 border border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 font-mono text-[10px]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {hasActiveConfig && (
              <>
                <span className="inline-flex items-center gap-1.5 text-yellow-400 font-bold uppercase tracking-wider">
                  <SlidersHorizontal size={12} />
                  LIVE INVERTER CONFIG:
                </span>
                {extra.cfgOutputPriorityCode && (
                  <span className="text-slate-300">
                    [01] OUT:{' '}
                    <strong className={extra.cfgOutputPriorityCode === 'UTI' ? 'text-amber-400' : 'text-emerald-400'}>
                      {extra.cfgOutputPriorityCode}
                    </strong>
                  </span>
                )}
                {extra.cfgChargerPriorityCode && (
                  <span className="text-slate-300">
                    [06] CHG:{' '}
                    <strong className={extra.cfgChargerPriorityCode === 'OSO' || extra.cfgChargerPriorityCode === 'CSO' ? 'text-emerald-400' : 'text-amber-400'}>
                      {extra.cfgChargerPriorityCode}
                    </strong>
                  </span>
                )}
                {extra.cfgBattToUtilVolts !== undefined && (
                  <span className="text-slate-300">
                    [04] B→U: <strong className="text-white">{Number(extra.cfgBattToUtilVolts).toFixed(1)}V</strong>
                  </span>
                )}
                {extra.cfgUtilToBattVolts !== undefined && (
                  <span className="text-slate-300">
                    [05] U→B: <strong className="text-white">{Number(extra.cfgUtilToBattVolts).toFixed(1)}V</strong>
                  </span>
                )}
                {extra.cfgBoostVolts !== undefined && (
                  <span className="text-slate-300">
                    [09] BOOST: <strong className="text-white">{Number(extra.cfgBoostVolts).toFixed(1)}V</strong>
                  </span>
                )}
                {extra.cfgFloatVolts !== undefined && (
                  <span className="text-slate-300">
                    [11] FLOAT: <strong className="text-white">{Number(extra.cfgFloatVolts).toFixed(1)}V</strong>
                  </span>
                )}
                {extra.cfgMaxTotalChargeAmps !== undefined && (
                  <span className="text-slate-300">
                    [07] MAX CHG: <strong className="text-white">{Number(extra.cfgMaxTotalChargeAmps).toFixed(0)}A</strong>
                  </span>
                )}
                {extra.cfgMaxAcChargeAmps !== undefined && (
                  <span className="text-slate-300">
                    [28] AC CHG: <strong className="text-white">{Number(extra.cfgMaxAcChargeAmps).toFixed(0)}A</strong>
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            {hasActiveConfig && solarBlockedByConfig && (
              <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 bg-amber-500/15 border border-amber-500/40 text-amber-300 uppercase">
                <AlertTriangle size={11} />
                MAINS PRIORITY ACTIVE — OPEN SETTINGS FOR SOLAR-FIRST
              </span>
            )}
            {faultRegisterPolled && activeFaultDefs.length === 0 && (
              <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 uppercase">
                <CheckCircle2 size={11} />
                FAULTS (0x0204): ALL CLEAR
              </span>
            )}
          </div>
        </div>
      )}

      {/* 4-Panel Full Telemetry Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
        <Panel title="Mains AC" tag="GRID SIDE" accent="bg-amber-500/10 text-amber-400 border-amber-500/20">
          <Row label="MAINS WATTS" value={num(mainsWatts, ' W', 0)} />
          <Row label="MAINS AMPS" value={num(mainsAmps, ' A', 2)} />
          <Row label="MAINS VOLTS" value={num(mainsVolts, ' V', 1)} />
          <Row label="APPARENT POWER" value={num(mainsVA, ' VA', 0)} />
          <Row
            label="POWER FACTOR"
            value={mainsPF !== null ? mainsPF.toFixed(2) : '--'}
            accent={mainsPF !== null ? (mainsPF >= 0.85 ? 'text-emerald-400' : mainsPF >= 0.6 ? 'text-amber-400' : 'text-rose-400') : undefined}
          />
          <Row label="GRID FREQ" value={num(extra.mainsFreq ?? extra.gridFreq ?? log.gridFreq, ' Hz', 2)} />
          <Row label="AC CHARGE AMPS (0x021E)" value={num(extra.acChargeAmps, ' A', 2)} />
          <Row label="AC CHARGE WATTS" value={num(extra.acChargeWatts, ' W', 0)} />
          <Row label="BYPASS KWH" value={num(extra.acBypassKwh, ' kWh', 3)} />
          <Row label="AC CHARGE KWH" value={num(extra.acChargeKwh, ' kWh', 3)} />
          <Row label="TOTAL MAINS KWH" value={num(extra.acMainsKwh, ' kWh', 3)} />
          {extra.invMainsTodayKwh !== undefined && (
            <Row label="INVERTER MAINS TODAY" value={`${num(extra.invMainsTodayKwh, ' kWh', 1)}${extra.invBypassTodayMin ? ` (${extra.invBypassTodayMin}m)` : ''}`} accent="text-amber-300" />
          )}
          {extra.invMainsChgTodayAh !== undefined && (
            <Row label="MAINS CHARGE TODAY" value={num(extra.invMainsChgTodayAh, ' Ah', 0)} accent="text-amber-300" />
          )}
        </Panel>

        <Panel title="Inverter" tag="CONVERSION" accent="bg-emerald-500/10 text-emerald-400 border-emerald-500/20">
          <Row
            label="STATUS"
            value={extra.inverterOn === undefined ? '--' : (extra.inverterOn ? 'ON' : 'OFF')}
            accent={extra.inverterOn === undefined ? undefined : (extra.inverterOn ? 'text-emerald-400' : 'text-amber-400')}
          />
          <Row
            label="MACHINE STATE"
            value={modeLabel}
            accent={extra.machineState === 10 ? 'text-rose-400' : extra.machineState === 4 ? 'text-amber-400' : 'text-emerald-300'}
          />
          <Row label="OUTPUT VOLTS" value={num(invVolts, ' V', 1)} />
          <Row label="OUTPUT WATTS" value={num(invWatts, ' W', 0)} />
          <Row label="LOAD AMPS (0x0219)" value={num(loadAmps, ' A', 2)} />
          {extra.inverterInductiveAmps !== undefined && (
            <Row label="INVERTER STAGE AMPS" value={num(extra.inverterInductiveAmps, ' A', 2)} />
          )}
          <Row label="APPARENT POWER" value={num(invVA, ' VA', 0)} />
          <Row
            label="POWER FACTOR"
            value={invPF !== null ? invPF.toFixed(2) : '--'}
            accent={invPF !== null ? (invPF >= 0.85 ? 'text-emerald-400' : invPF >= 0.6 ? 'text-amber-400' : 'text-rose-400') : undefined}
          />
          <Row label="AC OUTPUT FREQ" value={num(extra.acFreq ?? log.gridFreq, ' Hz', 2)} />
          <Row label="LOAD RATIO" value={num(extra.loadPct, ' %', 0)} />
          <Row label="DC BUS VOLTS" value={num(busVolts, ' V', 1)} />
          <Row label="INV HEATSINK TEMP" value={num(heatsinkTempC, ' °C', 1)} />
          {transformerTempC !== undefined && (
            <Row label="TRANSFORMER TEMP" value={num(transformerTempC, ' °C', 1)} />
          )}
          {ambientTempC !== undefined && (
            <Row label="AMBIENT TEMP" value={num(ambientTempC, ' °C', 1)} />
          )}
          <Row label="OVERALL AC KWH" value={num(extra.acTotalKwh, ' kWh', 3)} />
          {extra.invLoadTodayKwh !== undefined && (
            <Row label="INV LOAD TODAY / TOTAL" value={`${num(extra.invLoadTodayKwh, '', 1)} / ${num(extra.invLoadTotalKwh, ' kWh', 1)}`} accent="text-emerald-300" />
          )}
          {extra.invWorkDaysTotal !== undefined && (
            <Row label="LIFETIME RUN DAYS" value={num(extra.invWorkDaysTotal, ' days', 0)} accent="text-slate-300" />
          )}
        </Panel>

        <Panel title="PV Array" tag="DC INPUT" accent="bg-yellow-500/10 text-yellow-500 border-yellow-500/20">
          <Row label="WATTS IN" value={num(pvWatts, ' W', 0)} accent={Number(pvWatts) > 0 ? 'text-yellow-400' : undefined} />
          <Row label="AMPS IN" value={num(pvAmps, ' A', 2)} />
          <Row
            label="VOLTS IN"
            value={isVocStandby ? `${Number(pvVolts).toFixed(1)} V · Standby (Voc)` : num(pvVolts, ' V', 1)}
            accent={isVocStandby ? 'text-amber-300' : undefined}
          />
          <Row
            label="MPPT CHARGE STAGE"
            value={chargeStateLabel || '--'}
            accent={chargeStateLabel ? chargeStateAccent : undefined}
          />
          <Row
            label="PV→BATT AMPS (IBUCK)"
            value={num(pvBattChargeAmps, ' A', 1)}
            accent={Number(pvBattChargeAmps) > 0.1 ? 'text-emerald-400' : undefined}
          />
          <Row label="PV SURPLUS TO BATT" value={num(extra.pvToBatteryWatts, ' W', 0)} />
          <Row label="MPPT / DC-DC TEMP" value={num(dcdcTempC, ' °C', 1)} />
          <Row label="SOLAR TARGET" value={typeof extra.solarOutputTarget === 'string' ? extra.solarOutputTarget : '--'} />
          <Row label="SESSION PV KWH" value={num(extra.pvKwh, ' kWh', 3)} />
          {extra.invPvTodayKwh !== undefined && (
            <Row label="INVERTER PV TODAY" value={num(extra.invPvTodayKwh, ' kWh', 1)} accent="text-yellow-400" />
          )}
          {extra.invPvTotalKwh !== undefined && (
            <Row label="LIFETIME PV TOTAL" value={num(extra.invPvTotalKwh, ' kWh', 1)} accent="text-yellow-300" />
          )}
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
          <Row
            label="CHARGE STAGE (0x010B)"
            value={chargeStateLabel || '--'}
            accent={chargeStateLabel ? chargeStateAccent : undefined}
          />
          <Row
            label="TOTAL CHARGE POWER"
            value={num(extra.totalChargeWatts, ' W', 0)}
            accent={Number(extra.totalChargeWatts) > 0 ? 'text-emerald-400' : undefined}
          />
          {batteryTempC !== undefined && (
            <Row label="BATTERY TEMP (0x0103)" value={num(batteryTempC, ' °C', 1)} />
          )}
          <Row label="BATTERY USED KWH" value={num(extra.batteryUsedKwh, ' kWh', 3)} />
          {extra.invBattChgTodayAh !== undefined && (
            <Row
              label="TODAY CHG / DISCHG"
              value={`+${num(extra.invBattChgTodayAh, '', 0)} / -${num(extra.invBattDischgTodayAh, ' Ah', 0)}`}
              accent="text-sky-300"
            />
          )}
          <Row
            label="CHARGE RATE"
            value={
              extra.acChargeAmps !== undefined && Number(extra.acChargeAmps) > 0.1
                ? `+${Number(extra.acChargeAmps).toFixed(1)} A (AC)`
                : pvBattChargeAmps !== undefined && Number(pvBattChargeAmps) > 0.1
                ? `+${Number(pvBattChargeAmps).toFixed(1)} A (PV)`
                : extra.batteryChargeRate !== undefined && Number(extra.batteryChargeRate) > 0.1
                ? `+${Number(extra.batteryChargeRate).toFixed(1)} A`
                : '--'
            }
            accent={Number(extra.acChargeAmps || pvBattChargeAmps || extra.batteryChargeRate || 0) > 0.1 ? 'text-emerald-400' : undefined}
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
    </div>
  );
};
