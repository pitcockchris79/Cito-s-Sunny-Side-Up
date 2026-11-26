import React from 'react';
import {
  ResponsiveContainer,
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
} from 'recharts';
import { LogEntry } from '../types';
import { TrendingUp, Activity, Battery, Zap, Thermometer, BarChart3 } from 'lucide-react';

interface AnalyticsChartsProps {
  logs: LogEntry[];
}

const tooltipStyle = {
  backgroundColor: '#111318',
  borderRadius: '0px',
  border: '1px solid #334155',
  fontSize: '10px',
  fontFamily: 'monospace',
  color: '#f8fafc',
};

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({ logs }) => {
  const chartData = React.useMemo(() => {
    const sorted = [...logs]
      .filter((log) => log && log.timestamp)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const maxPoints = 160;
    const step = sorted.length > maxPoints ? Math.ceil(sorted.length / maxPoints) : 1;
    const sampled = step > 1 ? sorted.filter((_, idx) => idx % step === 0 || idx === sorted.length - 1) : sorted;

    return sampled.map((log) => {
      const d = new Date(log.timestamp);
      const validDate = !Number.isNaN(d.getTime());
      const extra: Record<string, any> = (log as any).extra || {};
      return {
        shortTime: validDate ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--',
        'PV Solar (W)': Number(log.solarWatts) || 0,
        'Inverter AC (W)': Number(log.inverterWatts) || 0,
        'Mains Grid (W)': Number(extra.mainsWatts) || 0,
        'Battery Volts (V)': Number(extra.batteryVolts ?? log.batteryVolts) || 0,
        'Battery SoC (%)': Number(log.batterySoC) || 0,
        'Mains Volts (V)': Number(extra.mainsVolts) || 0,
        'Grid Freq (Hz)': Number(extra.gridFreq ?? log.gridFreq) || 0,
        'Inverter Heatsink (°C)': Number(extra.inverterHeatsinkC ?? extra.heatsinkTempC ?? log.panelTemp) || 0,
        'MPPT / DC-DC (°C)': Number(extra.mpptHeatsinkC ?? extra.dcdcTempC) || 0,
        'DC Bus (V)': Number(extra.busVolts) || 0,
      };
    });
  }, [logs]);

  const dailyBars = React.useMemo(() => {
    const sorted = [...logs]
      .filter((l) => l && l.timestamp)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    const byDay: Record<string, { day: string; pvKwh: number; acKwh: number; mainsKwh: number }> = {};
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const t0 = new Date(prev.timestamp).getTime();
      const t1 = new Date(cur.timestamp).getTime();
      if (Number.isNaN(t0) || Number.isNaN(t1)) continue;
      const dtHrs = (t1 - t0) / 3600000;
      if (dtHrs <= 0 || dtHrs > 0.25) continue; // ignore gaps > 15 min
      const d = new Date(t1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString([], { month: 'short', day: '2-digit' });
      if (!byDay[key]) byDay[key] = { day: label, pvKwh: 0, acKwh: 0, mainsKwh: 0 };
      const pvAvg = ((Number(prev.solarWatts) || 0) + (Number(cur.solarWatts) || 0)) / 2;
      const acAvg = ((Number(prev.inverterWatts) || 0) + (Number(cur.inverterWatts) || 0)) / 2;
      const m0 = Number((prev as any).extra?.mainsWatts) || 0;
      const m1 = Number((cur as any).extra?.mainsWatts) || 0;
      const mainsAvg = (m0 + m1) / 2;
      byDay[key].pvKwh += (pvAvg * dtHrs) / 1000;
      byDay[key].acKwh += (acAvg * dtHrs) / 1000;
      byDay[key].mainsKwh += (mainsAvg * dtHrs) / 1000;
    }
    return Object.entries(byDay)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([, v]) => ({
        day: v.day,
        'Generated PV (kWh)': Number(v.pvKwh.toFixed(3)),
        'Used Inverter AC (kWh)': Number(v.acKwh.toFixed(3)),
        'Used Mains Grid (kWh)': Number(v.mainsKwh.toFixed(3)),
      }));
  }, [logs]);

  const kwhBars = React.useMemo(() => {
    if (logs.length === 0) return [];
    const latest = [...logs]
      .filter((l) => l && l.timestamp)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
    const extra: Record<string, any> = (latest as any)?.extra || {};
    return [
      { name: 'PV Input', kwh: Number(extra.pvKwh) || 0, color: '#eab308' },
      { name: 'Inverter AC', kwh: Number(extra.acTotalKwh) || 0, color: '#10b981' },
      { name: 'Mains Grid', kwh: Number(extra.acMainsKwh) || 0, color: '#f59e0b' },
      { name: 'Battery Used', kwh: Number(extra.batteryUsedKwh) || 0, color: '#38bdf8' },
    ];
  }, [logs]);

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
      </div>

      {/* Chart 6: Daily Generated vs Used Power (kWh per Day) + All-Time System Totals */}
      {dailyBars.length > 0 && (() => {
        const totPv = dailyBars.reduce((s, d) => s + d['Generated PV (kWh)'], 0);
        const totAc = dailyBars.reduce((s, d) => s + d['Used Inverter AC (kWh)'], 0);
        const totMains = dailyBars.reduce((s, d) => s + d['Used Mains Grid (kWh)'], 0);
        const totUsed = totAc + totMains;
        return (
        <div className="bg-[#111318] border border-slate-800 p-5">
          <div className="mb-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
                <BarChart3 size={14} className="text-yellow-500" />
                Daily &amp; Total System Energy (Generated vs Used kWh)
              </h3>
              <p className="text-[10px] text-slate-500 uppercase mt-0.5">
                Per-day solar PV generation (kWh) compared against Inverter AC and Mains Grid consumption (kWh)
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[10px] font-mono">
              <div className="bg-[#1A1C20] border border-yellow-500/30 px-2.5 py-1.5">
                <span className="text-slate-500 uppercase block text-[8px]">Total Generated (PV)</span>
                <span className="text-yellow-400 font-bold">{totPv.toFixed(3)} kWh</span>
              </div>
              <div className="bg-[#1A1C20] border border-emerald-500/30 px-2.5 py-1.5">
                <span className="text-slate-500 uppercase block text-[8px]">Total Inverter AC</span>
                <span className="text-emerald-400 font-bold">{totAc.toFixed(3)} kWh</span>
              </div>
              <div className="bg-[#1A1C20] border border-amber-500/30 px-2.5 py-1.5">
                <span className="text-slate-500 uppercase block text-[8px]">Total Mains Grid</span>
                <span className="text-amber-400 font-bold">{totMains.toFixed(3)} kWh</span>
              </div>
              <div className="bg-[#1A1C20] border border-sky-500/30 px-2.5 py-1.5">
                <span className="text-slate-500 uppercase block text-[8px]">Total System Used</span>
                <span className="text-sky-400 font-bold">{totUsed.toFixed(3)} kWh</span>
              </div>
            </div>
          </div>
          <div className="w-full h-64 min-w-0">
            <ResponsiveContainer width="100%" height={256} debounce={50}>
              <BarChart data={dailyBars} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" strokeOpacity={0.4} />
                <XAxis dataKey="day" stroke="#94a3b8" fontSize={10} tickLine={false} />
                <YAxis stroke="#475569" fontSize={9} tickLine={false} unit=" kWh" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend verticalAlign="top" height={30} iconType="square" wrapperStyle={{ fontSize: '10px' }} />
                <Bar dataKey="Generated PV (kWh)" fill="#eab308" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Used Inverter AC (kWh)" fill="#10b981" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Used Mains Grid (kWh)" fill="#f59e0b" radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
