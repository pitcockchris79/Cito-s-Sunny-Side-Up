import React, { useMemo, useState } from 'react';
import { LogEntry } from '../types';
import { AlertTriangle, ShieldAlert, WifiOff, RefreshCw, Download, CheckCircle2 } from 'lucide-react';
import { decodeFaultCode, parseActiveFaultCodes } from '../lib/powmrTelemetry';

export type EventCategory = 'fault' | 'warning' | 'disconnect' | 'mode';

export interface SystemEvent {
  id: string;
  timestamp: string;
  category: EventCategory;
  title: string;
  detail: string;
}

interface Props {
  logs: LogEntry[];
}

const fmtDuration = (sec: number): string => {
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${h}h ${m}m`;
};

export const SystemEventsLog: React.FC<Props> = ({ logs }) => {
  const [filter, setFilter] = useState<'all' | EventCategory>('all');

  const events = useMemo<SystemEvent[]>(() => {
    if (!logs || logs.length === 0) return [];

    let nominalV = 24;
    try {
      const saved = localStorage.getItem('sunny_system_settings');
      if (saved) {
        const p = JSON.parse(saved);
        if (p.batteryNominalVolts === 12 || p.batteryNominalVolts === 24 || p.batteryNominalVolts === 48) {
          nominalV = p.batteryNominalVolts;
        }
      }
    } catch {}
    const mult = nominalV / 24;
    const lowBattWarnV = 23.0 * mult;
    const lowBattFaultV = 22.0 * mult;
    const highBattFaultV = 29.2 * mult;

    const sorted = [...logs]
      .filter((l) => l && l.timestamp && !Number.isNaN(new Date(l.timestamp).getTime()))
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const out: SystemEvent[] = [];
    let prevTs: number | null = null;
    let prevMode: string | null = null;
    let prevInvOn: boolean | null = null;

    // Active condition latches so sustained warnings log once on entry & recovery
    let lowBattState: 'ok' | 'warn' | 'fault' = 'ok';
    let highBattActive = false;
    let highTempState: 'ok' | 'warn' | 'fault' = 'ok';
    let highLoadState: 'ok' | 'warn' | 'fault' = 'ok';
    let gridAnomalyActive = false;
    let invFaultActive = false;
    let activeHwFaults = new Set<number>();

    for (let i = 0; i < sorted.length; i++) {
      const log = sorted[i];
      const ts = new Date(log.timestamp).getTime();
      const ex: Record<string, any> = (log as any).extra || {};

      // 1. Telemetry disconnect / gap (> 90s for live 5s rows, > 600s for 5m rolled-up rows)
      if (prevTs !== null) {
        const gapSec = (ts - prevTs) / 1000;
        const prevLog = sorted[i - 1];
        const isRollupPair = String(log.id || '').startsWith('rollup-') || String(prevLog?.id || '').startsWith('rollup-');
        const gapThresholdSec = isRollupPair ? 600 : 90;
        if (gapSec > gapThresholdSec) {
          out.push({
            id: `disc-${i}`,
            timestamp: log.timestamp,
            category: 'disconnect',
            title: `Telemetry Disconnect (${fmtDuration(gapSec)})`,
            detail: `Bridge reconnected after ${fmtDuration(gapSec)} without readings (previous sample ${new Date(prevTs).toLocaleTimeString()}).`,
          });
        }
      }
      prevTs = ts;

      // 2. Inverter mode & power-state transitions
      const mode =
        typeof ex.mode === 'string'
          ? ex.mode
          : ex.mainsBypass === true
          ? 'MAINS BYPASS'
          : ex.mainsBypass === false
          ? 'INVERTER / BATTERY'
          : null;
      if (mode && prevMode && mode !== prevMode) {
        out.push({
          id: `mode-${i}`,
          timestamp: log.timestamp,
          category: 'mode',
          title: `Mode Change: ${prevMode} → ${mode}`,
          detail: `Batt ${Number(ex.batteryVolts ?? log.batteryVolts ?? 0).toFixed(1)}V · PV ${Math.round(log.solarWatts || 0)}W · AC ${Math.round(log.inverterWatts || 0)}W`,
        });
      }
      if (mode) prevMode = mode;

      if (typeof ex.inverterOn === 'boolean') {
        if (prevInvOn !== null && ex.inverterOn !== prevInvOn) {
          out.push({
            id: `invon-${i}`,
            timestamp: log.timestamp,
            category: 'mode',
            title: `Inverter Stage Turned ${ex.inverterOn ? 'ON' : 'OFF'}`,
            detail: `Mode: ${mode || 'UNKNOWN'} · Load ${Math.round(Number(ex.loadPct) || 0)}%`,
          });
        }
        prevInvOn = ex.inverterOn;
      }

      // 3a. Hardware fault codes from SRNE 0x0204–0x0207 (CurrFcode[0..3])
      const hwCodes = parseActiveFaultCodes(ex.faultCodes);
      const nextHwSet = new Set<number>(hwCodes);
      for (const code of hwCodes) {
        if (!activeHwFaults.has(code)) {
          const def = decodeFaultCode(code);
          out.push({
            id: `hwf-${code}-${i}`,
            timestamp: log.timestamp,
            category: def.affectsOutput ? 'fault' : 'warning',
            title: `Inverter Fault [${String(code).padStart(2, '0')}] ${def.name}`,
            detail: `${def.description} Fix: ${def.remedy}`,
          });
        }
      }
      activeHwFaults = nextHwSet;

      // 3b. Inverter fault state (SRNE V1.5-V1.96: 10 = Fault; 7=Mains->Inv, 8=Batt Activate, 9=Manual Shutdown)
      const ms = Number(ex.machineState);
      if (Number.isFinite(ms) && ms === 10) {
        if (!invFaultActive) {
          invFaultActive = true;
          out.push({
            id: `mstate-${i}`,
            timestamp: log.timestamp,
            category: 'fault',
            title: `Inverter Fault State (MachineState 10)`,
            detail: hwCodes.length > 0
              ? `Active fault codes: ${hwCodes.map((c) => `[${String(c).padStart(2, '0')}] ${decodeFaultCode(c).name}`).join(', ')}.`
              : `Controller reported MachineState=10 (FAULT). Check inverter LCD and breaker/battery status.`,
          });
        }
      } else {
        invFaultActive = false;
      }

      // 4. Battery voltage warnings / faults
      const bv = Number(ex.batteryVolts ?? log.batteryVolts);
      if (Number.isFinite(bv) && bv > 5) {
        if (bv <= lowBattFaultV) {
          if (lowBattState !== 'fault') {
            lowBattState = 'fault';
            out.push({
              id: `lb-f-${i}`,
              timestamp: log.timestamp,
              category: 'fault',
              title: `Critical Low Battery (${bv.toFixed(1)} V)`,
              detail: `Bank dropped below ${lowBattFaultV.toFixed(1)}V cutoff threshold for ${nominalV}V system (SoC ${log.batterySoC ?? '--'}%).`,
            });
          }
        } else if (bv <= lowBattWarnV) {
          if (lowBattState === 'ok') {
            lowBattState = 'warn';
            out.push({
              id: `lb-w-${i}`,
              timestamp: log.timestamp,
              category: 'warning',
              title: `Low Battery Warning (${bv.toFixed(1)} V)`,
              detail: `Bank dipped below ${lowBattWarnV.toFixed(1)}V warning threshold (SoC ${log.batterySoC ?? '--'}%).`,
            });
          }
        } else if (bv >= lowBattWarnV + 0.4 * mult) {
          lowBattState = 'ok';
        }

        if (bv >= highBattFaultV) {
          if (!highBattActive) {
            highBattActive = true;
            out.push({
              id: `hb-f-${i}`,
              timestamp: log.timestamp,
              category: 'fault',
              title: `High Battery Voltage (${bv.toFixed(1)} V)`,
              detail: `Bank exceeded ${highBattFaultV.toFixed(1)}V upper limit for ${nominalV}V bank.`,
            });
          }
        } else if (bv <= highBattFaultV - 0.5 * mult) {
          highBattActive = false;
        }
      }

      // 5. Thermal warnings / faults
      const tempC = Math.max(
        Number(ex.heatsinkTempC ?? log.panelTemp) || 0,
        Number(ex.dcdcTempC ?? ex.mpptHeatsinkC) || 0
      );
      if (tempC >= 65) {
        if (highTempState !== 'fault') {
          highTempState = 'fault';
          out.push({
            id: `tmp-f-${i}`,
            timestamp: log.timestamp,
            category: 'fault',
            title: `Over-Temperature Alert (${tempC.toFixed(1)} °C)`,
            detail: `Heatsink/MPPT reached ${tempC.toFixed(1)}°C (≥ 65°C). Verify airflow and cooling fans.`,
          });
        }
      } else if (tempC >= 55) {
        if (highTempState === 'ok') {
          highTempState = 'warn';
          out.push({
            id: `tmp-w-${i}`,
            timestamp: log.timestamp,
            category: 'warning',
            title: `Elevated Inverter Temperature (${tempC.toFixed(1)} °C)`,
            detail: `Heatsink/MPPT climbed above 55°C under ${Math.round(log.inverterWatts || 0)}W load.`,
          });
        }
      } else if (tempC <= 50) {
        highTempState = 'ok';
      }

      // 6. High load / overload
      const loadPct = Number(ex.loadPct);
      if (Number.isFinite(loadPct)) {
        if (loadPct >= 95) {
          if (highLoadState !== 'fault') {
            highLoadState = 'fault';
            out.push({
              id: `ld-f-${i}`,
              timestamp: log.timestamp,
              category: 'fault',
              title: `Inverter Overload Risk (${loadPct.toFixed(0)}%)`,
              detail: `AC load hit ${Math.round(log.inverterWatts || 0)}W (${loadPct.toFixed(0)}% of rated capacity).`,
            });
          }
        } else if (loadPct >= 80) {
          if (highLoadState === 'ok') {
            highLoadState = 'warn';
            out.push({
              id: `ld-w-${i}`,
              timestamp: log.timestamp,
              category: 'warning',
              title: `High Inverter Load (${loadPct.toFixed(0)}%)`,
              detail: `AC output at ${Math.round(log.inverterWatts || 0)}W (${loadPct.toFixed(0)}% load).`,
            });
          }
        } else if (loadPct <= 70) {
          highLoadState = 'ok';
        }
      }

      // 7. Utility grid voltage / frequency anomaly (when grid is present)
      const mv = Number(ex.mainsVolts);
      const gf = Number(ex.gridFreq ?? log.gridFreq);
      const gridPresent = Number.isFinite(mv) && mv > 50;
      const gridBad =
        gridPresent && (mv < 105 || mv > 132 || (Number.isFinite(gf) && gf > 10 && (gf < 59.0 || gf > 61.0)));
      if (gridBad) {
        if (!gridAnomalyActive) {
          gridAnomalyActive = true;
          out.push({
            id: `grid-${i}`,
            timestamp: log.timestamp,
            category: 'warning',
            title: `Utility Grid Out of Spec (${mv.toFixed(1)}V · ${Number.isFinite(gf) ? gf.toFixed(2) : '--'}Hz)`,
            detail: `Mains voltage/frequency drifted outside normal 105–132V / 59–61Hz window.`,
          });
        }
      } else if (gridPresent) {
        gridAnomalyActive = false;
      }
    }

    // Live stale-link check
    if (sorted.length > 0) {
      const latestTs = new Date(sorted[sorted.length - 1].timestamp).getTime();
      const ageSec = (Date.now() - latestTs) / 1000;
      if (ageSec > 45) {
        out.push({
          id: 'live-stale',
          timestamp: new Date().toISOString(),
          category: 'disconnect',
          title: `Bridge Currently Offline (${fmtDuration(ageSec)} since last sample)`,
          detail: `No telemetry received since ${new Date(latestTs).toLocaleString()}.`,
        });
      }
    }

    return out.reverse();
  }, [logs]);

  const counts = useMemo(() => {
    const c = { fault: 0, warning: 0, disconnect: 0, mode: 0 };
    for (const e of events) c[e.category]++;
    return c;
  }, [events]);

  const visible = filter === 'all' ? events : events.filter((e) => e.category === filter);

  const exportCsv = () => {
    const rows = [
      ['timestamp', 'category', 'title', 'detail'].join(','),
      ...visible.map((e) =>
        [e.timestamp, e.category, `"${e.title.replace(/"/g, '""')}"`, `"${e.detail.replace(/"/g, '""')}"`].join(',')
      ),
    ].join('\n');
    const blob = new Blob([rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sunny-events-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const badgeStyle = (cat: EventCategory) => {
    switch (cat) {
      case 'fault':
        return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
      case 'warning':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
      case 'disconnect':
        return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
      case 'mode':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    }
  };

  const iconFor = (cat: EventCategory) => {
    switch (cat) {
      case 'fault':
        return <ShieldAlert size={14} className="text-rose-400 shrink-0 mt-0.5" />;
      case 'warning':
        return <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />;
      case 'disconnect':
        return <WifiOff size={14} className="text-sky-400 shrink-0 mt-0.5" />;
      case 'mode':
        return <RefreshCw size={14} className="text-emerald-400 shrink-0 mt-0.5" />;
    }
  };

  return (
    <div className="space-y-5 font-mono">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-[#111318] border border-slate-800 p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-rose-400">Faults</div>
          <div className="text-3xl font-extrabold text-white mt-1">{counts.fault}</div>
        </div>
        <div className="bg-[#111318] border border-slate-800 p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-amber-400">Warnings</div>
          <div className="text-3xl font-extrabold text-white mt-1">{counts.warning}</div>
        </div>
        <div className="bg-[#111318] border border-slate-800 p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-sky-400">Disconnects</div>
          <div className="text-3xl font-extrabold text-white mt-1">{counts.disconnect}</div>
        </div>
        <div className="bg-[#111318] border border-slate-800 p-4">
          <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">Mode Changes</div>
          <div className="text-3xl font-extrabold text-white mt-1">{counts.mode}</div>
        </div>
      </div>

      {/* Filter & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111318] border border-slate-800 px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['all', `ALL (${events.length})`],
            ['fault', `FAULTS (${counts.fault})`],
            ['warning', `WARNINGS (${counts.warning})`],
            ['disconnect', `DISCONNECTS (${counts.disconnect})`],
            ['mode', `MODE CHANGES (${counts.mode})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider border cursor-pointer transition-colors ${
                filter === key
                  ? 'bg-yellow-500 text-slate-950 border-yellow-400'
                  : 'bg-[#0A0B0D] text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={exportCsv}
          disabled={visible.length === 0}
          className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider bg-[#1A1C20] hover:bg-slate-800 text-slate-200 border border-slate-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Download size={12} />
          EXPORT CSV
        </button>
      </div>

      {/* Event Feed */}
      <div className="bg-[#111318] border border-slate-800 divide-y divide-slate-800/70 max-h-[65vh] overflow-y-auto">
        {visible.length === 0 ? (
          <div className="p-10 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
            <CheckCircle2 size={22} className="text-emerald-400" />
            <span className="font-bold uppercase tracking-wider text-white">No Events Recorded</span>
            <span className="text-[10px] text-slate-500 uppercase">
              No faults, warnings, disconnects, or mode transitions match this filter.
            </span>
          </div>
        ) : (
          visible.map((ev) => (
            <div key={ev.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2 hover:bg-[#151821]">
              <div className="flex items-start gap-3">
                {iconFor(ev.category)}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[9px] font-bold uppercase px-2 py-0.5 border ${badgeStyle(ev.category)}`}>
                      {ev.category}
                    </span>
                    <span className="text-xs font-bold text-white">{ev.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">{ev.detail}</p>
                </div>
              </div>
              <span className="text-[10px] text-slate-400 font-semibold shrink-0 sm:text-right">
                {new Date(ev.timestamp).toLocaleDateString()} · {new Date(ev.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
