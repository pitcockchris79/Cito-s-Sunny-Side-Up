import React from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
  ReferenceLine,
} from 'recharts';
import { LogEntry } from '../types';
import { apiFetch } from '../lib/api';
import { lttbDownsample } from '../lib/metrics';
import { TrendingUp, Activity, Battery, Zap, Thermometer, BarChart3, Gauge, Calendar, CloudSun } from 'lucide-react';

interface AnalyticsChartsProps {
  logs: LogEntry[];
}

type TimeRange = '15M' | '1H' | '6H' | '24H' | '7D' | 'ALL';

const RANGE_MS: Record<Exclude<TimeRange, 'ALL'>, number> = {
  '15M': 15 * 60 * 1000,
  '1H': 60 * 60 * 1000,
  '6H': 6 * 60 * 60 * 1000,
  '24H': 24 * 60 * 60 * 1000,
  '7D': 7 * 24 * 60 * 60 * 1000,
};

const tooltipStyle = {
  backgroundColor: '#111318',
  borderRadius: '0px',
  border: '1px solid #334155',
  fontSize: '10px',
  fontFamily: 'monospace',
  color: '#f8fafc',
};

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({ logs }) => {
  const [range, setRange] = React.useState<TimeRange>('ALL');
  const [weather, setWeather] = React.useState<any | null>(null);

  React.useEffect(() => {
    let active = true;
    const loadWeather = () => {
      apiFetch('/api/weather')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d && d.enabled && !d.error) setWeather(d);
        })
        .catch(() => {});
    };
    loadWeather();
    const id = setInterval(loadWeather, 15 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const sortedLogs = React.useMemo(() => {
    return [...logs]
      .filter((log) => log && log.timestamp && !Number.isNaN(new Date(log.timestamp).getTime()))
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }, [logs]);

  const filteredLogs = React.useMemo(() => {
    if (range === 'ALL' || sortedLogs.length === 0) return sortedLogs;
    const latestTs = new Date(sortedLogs[sortedLogs.length - 1].timestamp).getTime();
    const cutoff = latestTs - RANGE_MS[range];
    const inWindow = sortedLogs.filter((l) => new Date(l.timestamp).getTime() >= cutoff);
    return inWindow.length > 0 ? inWindow : sortedLogs;
  }, [sortedLogs, range]);

  const chartData = React.useMemo(() => {
    const maxPoints = 160;
    const sampled = filteredLogs.length > maxPoints
      ? lttbDownsample(
          filteredLogs,
          maxPoints,
          (l, idx) => {
            const t = new Date(l.timestamp).getTime();
            return Number.isFinite(t) ? t : idx;
          },
          (l) => (Number(l.solarWatts) || 0) + (Number(l.inverterWatts) || 0)
        )
      : filteredLogs;

    return sampled.map((log) => {
      const d = new Date(log.timestamp);
      const validDate = !Number.isNaN(d.getTime());
      const extra: Record<string, any> = (log as any).extra || {};
      const battAmps = Number(extra.batteryAmps ?? log.batteryAmps);
      const battVolts = Number(extra.batteryVolts ?? log.batteryVolts) || 0;
      // Prefer normalized consumer display amps (+ = charging, - = discharging)
      const netBattAmps = typeof extra.batteryDisplayAmps === 'number' && Number.isFinite(extra.batteryDisplayAmps)
        ? Number(extra.batteryDisplayAmps.toFixed(2))
        : (Number.isFinite(battAmps) ? Number((-battAmps).toFixed(2)) : 0);
      const netBattWatts = battVolts > 0 ? Math.round(netBattAmps * battVolts) : 0;
      return {
        shortTime: validDate ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--',
        'PV Solar (W)': Number(log.solarWatts) || 0,
        'Inverter AC (W)': Number(log.inverterWatts) || 0,
        'Mains Grid (W)': Number(extra.mainsWatts) || 0,
        'Battery Volts (V)': battVolts,
        'Battery SoC (%)': Number(log.batterySoC) || 0,
        'Battery Net (A)': netBattAmps,
        'Battery Net (W)': netBattWatts,
        'Inverter Load (%)': Number(extra.loadPct) || 0,
        'Efficiency (%)': (() => {
          const e = Number(log.efficiency);
          return Number.isFinite(e) && e > 0 && e <= 98 ? e : null;
        })(),
        'Mains Volts (V)': Number(extra.mainsVolts) || 0,
        'Grid Freq (Hz)': Number(extra.gridFreq ?? log.gridFreq) || 0,
        'Inverter Heatsink (°C)': Number(extra.inverterHeatsinkC ?? extra.heatsinkTempC ?? log.panelTemp) || 0,
        'MPPT / DC-DC (°C)': Number(extra.mpptHeatsinkC ?? extra.dcdcTempC) || 0,
        'DC Bus (V)': Number(extra.busVolts) || 0,
      };
    });
  }, [filteredLogs]);

  const windowSpanLabel = React.useMemo(() => {
    if (filteredLogs.length === 0) return '';
    const first = new Date(filteredLogs[0].timestamp);
    const last = new Date(filteredLogs[filteredLogs.length - 1].timestamp);
    const sameDay = first.toDateString() === last.toDateString();
    const fmt = (d: Date) =>
      sameDay
        ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : `${d.toLocaleDateString([], { month: 'short', day: '2-digit' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    return `${fmt(first)} – ${fmt(last)}`;
  }, [filteredLogs]);

  const dailyYield = React.useMemo(() => {
    const groupByHour = range === '15M' || range === '1H' || range === '6H' || range === '24H';
    const byBucket = new Map<string, { label: string; pvWh: number; acWh: number; mainsWh: number }>();
    for (let i = 1; i < filteredLogs.length; i++) {
      const prev = filteredLogs[i - 1];
      const log = filteredLogs[i];
      const t0 = new Date(prev.timestamp).getTime();
      const t1 = new Date(log.timestamp).getTime();
      if (!Number.isFinite(t0) || !Number.isFinite(t1)) continue;
      const dtHours = (t1 - t0) / 3_600_000;
      // Drop disconnect gaps > 1h instead of clamping to 1h and fabricating energy
      if (dtHours <= 0 || dtHours > 1) continue;

      const d = new Date(t1);
      const dayTag = d.toLocaleDateString([], { month: 'short', day: '2-digit' });
      const timeTag = d.toLocaleTimeString([], { hour: '2-digit', minute: range === '15M' ? '2-digit' : undefined });
      // Include date in hourly key so 24H windows spanning two days never collide on the same hour
      const key = groupByHour ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}${range === '15M' ? `-${d.getMinutes()}` : ''}` : dayTag;
      const label = groupByHour ? (range === '24H' ? `${dayTag} ${timeTag}` : timeTag) : dayTag;

      const prevEx: Record<string, any> = (prev as any).extra || {};
      const currEx: Record<string, any> = (log as any).extra || {};
      const entry = byBucket.get(key) || { label, pvWh: 0, acWh: 0, mainsWh: 0 };
      entry.pvWh += ((Math.max(0, Number(prev.solarWatts) || 0) + Math.max(0, Number(log.solarWatts) || 0)) / 2) * dtHours;
      entry.acWh += ((Math.max(0, Number(prev.inverterWatts) || 0) + Math.max(0, Number(log.inverterWatts) || 0)) / 2) * dtHours;
      entry.mainsWh += ((Math.max(0, Number(prevEx.mainsWatts) || 0) + Math.max(0, Number(currEx.mainsWatts) || 0)) / 2) * dtHours;
      byBucket.set(key, entry);
    }
    return Array.from(byBucket.values())
      .slice(-24)
      .map((v) => ({
        day: v.label,
        'PV (kWh)': Number((v.pvWh / 1000).toFixed(3)),
        'Inverter AC (kWh)': Number((v.acWh / 1000).toFixed(3)),
        'Mains Grid (kWh)': Number((v.mainsWh / 1000).toFixed(3)),
      }));
  }, [filteredLogs, range]);

  const kwhBars = React.useMemo(() => {
    if (filteredLogs.length === 0) return [];
    const firstExtra: Record<string, any> = (filteredLogs[0] as any)?.extra || {};
    const lastExtra: Record<string, any> = (filteredLogs[filteredLogs.length - 1] as any)?.extra || {};

    if (range === 'ALL') {
      return [
        { name: 'PV Input', kwh: Number(lastExtra.pvKwh) || 0, color: '#eab308' },
        { name: 'Inverter AC', kwh: Number(lastExtra.acTotalKwh) || 0, color: '#10b981' },
        { name: 'Mains Grid', kwh: Number(lastExtra.acMainsKwh) || 0, color: '#f59e0b' },
        { name: 'Battery Used', kwh: Number(lastExtra.batteryUsedKwh) || 0, color: '#38bdf8' },
      ];
    }

    // For bounded windows, compute delta from cumulative counters or fall back to integrated Wh
    let pvWh = 0;
    let acWh = 0;
    let mainsWh = 0;
    let battWh = 0;
    for (let i = 1; i < filteredLogs.length; i++) {
      const prev = filteredLogs[i - 1];
      const curr = filteredLogs[i];
      const dtHours = (new Date(curr.timestamp).getTime() - new Date(prev.timestamp).getTime()) / 3_600_000;
      if (dtHours <= 0 || dtHours > 1) continue;
      const exPrev: Record<string, any> = (prev as any).extra || {};
      const ex: Record<string, any> = (curr as any).extra || {};
      pvWh += (((Number(prev.solarWatts) || 0) + (Number(curr.solarWatts) || 0)) / 2) * dtHours;
      acWh += (((Number(prev.inverterWatts) || 0) + (Number(curr.inverterWatts) || 0)) / 2) * dtHours;
      mainsWh += (((Number(exPrev.mainsWatts) || 0) + (Number(ex.mainsWatts) || 0)) / 2) * dtHours;
      const bAPrev = Number(exPrev.batteryAmps ?? prev.batteryAmps);
      const bVPrev = Number(exPrev.batteryVolts ?? prev.batteryVolts);
      const bA = Number(ex.batteryAmps ?? curr.batteryAmps);
      const bV = Number(ex.batteryVolts ?? curr.batteryVolts);
      const pPrev = Number.isFinite(bAPrev) && Number.isFinite(bVPrev) && bAPrev > 0 ? bAPrev * bVPrev : 0;
      const pCurr = Number.isFinite(bA) && Number.isFinite(bV) && bA > 0 ? bA * bV : 0;
      battWh += ((pPrev + pCurr) / 2) * dtHours;
    }

    const deltaOr = (key: string, fallbackWh: number) => {
      const a = Number(firstExtra[key]);
      const b = Number(lastExtra[key]);
      if (Number.isFinite(a) && Number.isFinite(b) && b >= a && (b - a) > 0) {
        return Number((b - a).toFixed(3));
      }
      return Number((fallbackWh / 1000).toFixed(3));
    };

    return [
      { name: 'PV Input', kwh: deltaOr('pvKwh', pvWh), color: '#eab308' },
      { name: 'Inverter AC', kwh: deltaOr('acTotalKwh', acWh), color: '#10b981' },
      { name: 'Mains Grid', kwh: deltaOr('acMainsKwh', mainsWh), color: '#f59e0b' },
      { name: 'Battery Used', kwh: deltaOr('batteryUsedKwh', battWh), color: '#38bdf8' },
    ];
  }, [filteredLogs, range]);

  if (logs.length === 0) {
    return (
      <div className="bg-[#111318] border border-slate-800 p-6 h-full flex flex-col items-center justify-center py-20 font-mono">
        <div className="p-3 bg-[#1A1C20] border border-slate-800 text-slate-500 mb-3">
          <Activity size={20} />
        </div>
        <p className="text-xs font-bold text-white uppercase tracking-widest">Analytics Charts Offline</p>
        <p className="text-[10px] text-slate-500 mt-1.5 max-w-xs text-center font-mono uppercase leading-normal">
          Interactive graphs will populate as soon as register samples are written to the database.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 font-mono">
      {/* Time-Range Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111318] border border-slate-800 px-5 py-3">
        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
          Telemetry Window: <span className="text-white">{windowSpanLabel}</span> ({filteredLogs.length.toLocaleString()} samples)
        </span>
        <div className="flex items-center gap-1 bg-[#0A0B0D] border border-slate-800 p-1">
          {(['15M', '1H', '6H', '24H', '7D', 'ALL'] as TimeRange[]).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`px-3 py-1 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                range === r ? 'bg-yellow-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {/* Chart 1: Full-Width Power Flow Envelope */}
      <div className="bg-[#111318] border border-slate-800 p-5">
        <div className="mb-3">
          <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
            <TrendingUp size={14} className="text-yellow-500" />
            Live Power Flow Envelope (PV vs Inverter vs Mains)
          </h3>
          <p className="text-[10px] text-slate-500 uppercase mt-0.5">
            Real-time wattage across solar generation, inverter output, and utility grid bypass
          </p>
        </div>
        <div className="w-full h-72 min-w-0">
          <ResponsiveContainer width="100%" height={288} debounce={50}>
            <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
              <defs>
                <linearGradient id="gSolar" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#eab308" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#eab308" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="gInv" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="gMains" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
              <XAxis dataKey="shortTime" stroke="#475569" fontSize={9} tickLine={false} />
              <YAxis stroke="#475569" fontSize={9} tickLine={false} unit="W" />
              <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
              <Legend verticalAlign="top" height={32} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
              <Area type="monotone" dataKey="PV Solar (W)" stroke="#eab308" strokeWidth={2} fill="url(#gSolar)" isAnimationActive={false} />
              <Area type="monotone" dataKey="Inverter AC (W)" stroke="#10b981" strokeWidth={2} fill="url(#gInv)" isAnimationActive={false} />
              <Area type="monotone" dataKey="Mains Grid (W)" stroke="#f59e0b" strokeWidth={2} fill="url(#gMains)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 2-Column Grid of Sweet Telemetry Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Chart 2: Battery Voltage & SoC */}
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Battery size={14} className="text-sky-400" />
              Battery Bank Voltage &amp; State of Charge
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">24V bank voltage trend vs remaining SoC %</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <LineChart data={chartData} margin={{ top: 10, right: 0, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="shortTime" stroke="#475569" fontSize={9} tickLine={false} />
                <YAxis yAxisId="left" stroke="#38bdf8" fontSize={9} tickLine={false} domain={['auto', 'auto']} unit="V" />
                <YAxis yAxisId="right" orientation="right" stroke="#10b981" fontSize={9} tickLine={false} domain={[0, 100]} unit="%" />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Line yAxisId="left" type="monotone" dataKey="Battery Volts (V)" stroke="#38bdf8" strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line yAxisId="right" type="monotone" dataKey="Battery SoC (%)" stroke="#10b981" strokeWidth={2} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 3: Mains Grid Voltage & Frequency */}
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Zap size={14} className="text-amber-400" />
              Utility Grid Voltage &amp; Frequency Stability
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">AC mains input voltage (V) and line frequency (Hz)</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <LineChart data={chartData} margin={{ top: 10, right: 0, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="shortTime" stroke="#475569" fontSize={9} tickLine={false} />
                <YAxis yAxisId="left" stroke="#f59e0b" fontSize={9} tickLine={false} domain={['auto', 'auto']} unit="V" />
                <YAxis yAxisId="right" orientation="right" stroke="#a855f7" fontSize={9} tickLine={false} domain={[58, 62]} unit="Hz" />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Line yAxisId="left" type="monotone" dataKey="Mains Volts (V)" stroke="#f59e0b" strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line yAxisId="right" type="monotone" dataKey="Grid Freq (Hz)" stroke="#a855f7" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 4: Thermal Profile */}
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Thermometer size={14} className="text-rose-400" />
              Inverter &amp; MPPT Thermal Profile
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">Live heatsink &amp; DC-DC converter temperatures (°C)</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <defs>
                  <linearGradient id="gTemp1" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="gTemp2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#fb923c" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#fb923c" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="shortTime" stroke="#475569" fontSize={9} tickLine={false} />
                <YAxis stroke="#475569" fontSize={9} tickLine={false} unit="°C" domain={['auto', 'auto']} />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Area type="monotone" dataKey="Inverter Heatsink (°C)" stroke="#f43f5e" strokeWidth={2} fill="url(#gTemp1)" isAnimationActive={false} />
                <Area type="monotone" dataKey="MPPT / DC-DC (°C)" stroke="#fb923c" strokeWidth={2} fill="url(#gTemp2)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 5: Cumulative Energy (kWh) Breakdown */}
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <BarChart3 size={14} className="text-emerald-400" />
              Accumulated Energy Breakdown (kWh)
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">Tracked kWh across PV, Inverter AC, Mains Grid &amp; Battery</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <BarChart data={kwhBars} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={10} tickLine={false} />
                <YAxis stroke="#475569" fontSize={9} tickLine={false} unit=" kWh" />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => [`${Number(v).toFixed(3)} kWh`, 'Energy']} />
                <Bar dataKey="kwh" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                  {kwhBars.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 6: Battery Net Current & Power (Charge vs. Discharge) */}
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Battery size={14} className="text-emerald-400" />
              Battery Net Current &amp; Power (+Charge / -Discharge)
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">Positive = charging bank, negative = discharging to load</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <AreaChart data={chartData} margin={{ top: 10, right: 0, left: -15, bottom: 0 }}>
                <defs>
                  <linearGradient id="gBattNet" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.2} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="shortTime" stroke="#475569" fontSize={9} tickLine={false} />
                <YAxis yAxisId="left" stroke="#10b981" fontSize={9} tickLine={false} unit="A" />
                <YAxis yAxisId="right" orientation="right" stroke="#38bdf8" fontSize={9} tickLine={false} unit="W" />
                <ReferenceLine yAxisId="left" y={0} stroke="#64748b" strokeDasharray="3 3" />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Area yAxisId="left" type="monotone" dataKey="Battery Net (A)" stroke="#10b981" strokeWidth={2} fill="url(#gBattNet)" isAnimationActive={false} />
                <Line yAxisId="right" type="monotone" dataKey="Battery Net (W)" stroke="#38bdf8" strokeWidth={1.5} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 7: Inverter Load % & Conversion Efficiency */}
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Gauge size={14} className="text-yellow-400" />
              Inverter Load % &amp; Conversion Efficiency
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">AC load headroom vs DC-to-AC conversion efficiency</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <LineChart data={chartData} margin={{ top: 10, right: 0, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="shortTime" stroke="#475569" fontSize={9} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={9} tickLine={false} domain={[0, 100]} unit="%" />
                <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Line type="monotone" dataKey="Inverter Load (%)" stroke="#eab308" strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="Efficiency (%)" stroke="#10b981" strokeWidth={2} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 8: Daily Energy Yield (Last 7 Days) */}
        <div className="bg-[#111318] border border-slate-800 p-5 xl:col-span-2">
          <div className="mb-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Calendar size={14} className="text-sky-400" />
              {range === '7D' || range === 'ALL' ? 'Daily Energy Yield' : `Hourly Energy Yield (${range})`}
            </h3>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5">Estimated daily kWh harvested from PV vs Inverter AC output and Mains grid</p>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <BarChart data={dailyYield} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="day" stroke="#94a3b8" fontSize={10} tickLine={false} />
                <YAxis stroke="#475569" fontSize={9} tickLine={false} unit=" kWh" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Bar dataKey="PV (kWh)" fill="#eab308" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Inverter AC (kWh)" fill="#10b981" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Mains Grid (kWh)" fill="#f59e0b" radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 9: Solar Weather Overlay & Self-Learning 48h PV Forecast */}
        {weather && Array.isArray(weather.hourly) && weather.hourly.length > 0 && (
          <div className="bg-[#111318] border border-slate-800 p-5 xl:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
                  <CloudSun size={14} className="text-yellow-400" />
                  Solar Weather Overlay &amp; 48h PV Yield Forecast
                </h3>
                <p className="text-[10px] text-slate-500 uppercase mt-0.5">
                  Actual PV vs learned forecast ({weather.arrayWatts}W array · {weather.learnedDeratePct}% factor from {weather.learnedHours} daylight hr{weather.learnedHours === 1 ? '' : 's'}) &amp; sky cloud cover
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="bg-[#0A0B0D] border border-slate-800 px-2.5 py-1 text-slate-200 font-bold uppercase">
                  {weather.current?.condition} · {Math.round((weather.current?.tempC ?? 0) * 9 / 5 + 32)}°F · {weather.current?.cloudCoverPct}% Clouds · {weather.current?.irradianceWm2} W/m²
                </span>
                <span className="bg-yellow-500/10 border border-yellow-500/30 px-2.5 py-1 text-yellow-300 font-bold uppercase">
                  Today: {weather.todayForecastKwh} kWh
                </span>
                <span className="bg-sky-500/10 border border-sky-500/30 px-2.5 py-1 text-sky-300 font-bold uppercase">
                  Tomorrow: {weather.tomorrowForecastKwh} kWh
                </span>
              </div>
            </div>
            <div className="w-full h-64 min-w-0">
              <ResponsiveContainer width="100%" height={256} debounce={50}>
                <ComposedChart
                  data={weather.hourly.map((h: any) => ({
                    time: `${h.dayKey.slice(5)} ${h.hourLabel}`,
                    'Forecast PV (W)': h.forecastPvWatts,
                    'Actual PV (W)': h.actualPvWatts,
                    'Cloud Cover (%)': h.cloudCoverPct,
                  }))}
                  margin={{ top: 10, right: 0, left: -15, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="gFcst" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                  <XAxis dataKey="time" stroke="#475569" fontSize={9} tickLine={false} minTickGap={24} />
                  <YAxis yAxisId="left" stroke="#eab308" fontSize={9} tickLine={false} unit="W" />
                  <YAxis yAxisId="right" orientation="right" stroke="#94a3b8" fontSize={9} tickLine={false} domain={[0, 100]} unit="%" />
                  <Tooltip contentStyle={tooltipStyle} labelStyle={{ fontWeight: 'bold', color: '#94a3b8' }} />
                  <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                  <Area yAxisId="left" type="monotone" dataKey="Forecast PV (W)" stroke="#38bdf8" strokeWidth={2} fill="url(#gFcst)" isAnimationActive={false} />
                  <Line yAxisId="left" type="monotone" dataKey="Actual PV (W)" stroke="#eab308" strokeWidth={2.5} dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />
                  <Line yAxisId="right" type="monotone" dataKey="Cloud Cover (%)" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
