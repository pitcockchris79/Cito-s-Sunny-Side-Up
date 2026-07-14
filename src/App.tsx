import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { jsPDF } from 'jspdf';
import { LogEntry } from './types';
import { InverterForm } from './components/InverterForm';
import { LogTable } from './components/LogTable';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { HardwareIntegration } from './components/HardwareIntegration';
import { Login } from './components/Login';
import { Dashboard } from './components/Dashboard';
import { History } from './components/History';
import { InvertersPanel } from './components/InvertersPanel';
import { Setup } from './components/Setup';
import { AIAnalyst } from './components/AIAnalyst';
import {
  Sun,
  Zap,
  TrendingUp,
  Gauge,
  Settings,
  RefreshCw,
  ShieldCheck,
  Info,
  Database,
  Download,
  DollarSign,
  Leaf,
  FileText,
  User,
  Lock,
  AlertTriangle,
  BarChart3,
  Clock,
  Server,
  Cpu,
  Moon,
  Globe,
} from 'lucide-react';
import { getApiUrl, fetchHealth, seedLogs } from './lib/api';
import { SSEClient } from './lib/sse';

type Tab = 'dashboard' | 'history' | 'inverters' | 'ai' | 'settings' | 'hardware';

export default function App() {
  // ── Auth state ─────────────────────────────────────────────────────────────
  const [user, setUser] = useState<{ id: string; email: string; displayName: string } | null>(() => {
    try {
      const u = localStorage.getItem('solar_user');
      return u ? JSON.parse(u) : null;
    } catch {
      return null;
    }
  });

  const [jwt] = useState<string | null>(localStorage.getItem('solar_jwt'));
  const [showSetup, setShowSetup] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);

  // ── UI state ───────────────────────────────────────────────────────────────
  const [tab, setTab] = useState<Tab>('dashboard');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('solar_dark_mode');
    return saved !== 'false';
  });
  const [backendUrl, setBackendUrl] = useState<string>(() => {
    return localStorage.getItem('solar_backend_url') || '';
  });
  const [systemCapacityW, setSystemCapacityW] = useState<number>(4000);
  const [systemMode, setSystemMode] = useState<'grid-tied' | 'hybrid' | 'off-grid'>(() => {
    const saved = localStorage.getItem('solar_logger_system_mode');
    return (saved as any) || 'hybrid';
  });
  const [utilityRate, setUtilityRate] = useState<number>(() => {
    const saved = localStorage.getItem('solar_logger_utility_rate');
    return saved ? parseFloat(saved) : 0.16;
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // ── SSE ───────────────────────────────────────────────────────────────────
  const [sseClient, setSseClient] = useState<SSEClient | null>(null);

  // ── Auth check ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!jwt) {
      setAuthChecked(true);
      return;
    }
    fetchHealth()
      .then((health) => {
        if (!health.hasUser) setShowSetup(true);
      })
      .catch(() => {
        // Backend not reachable; show login anyway
      })
      .finally(() => setAuthChecked(true));
  }, [jwt]);

  // ── Dark mode ──────────────────────────────────────────────────────────────
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('solar_dark_mode', String(darkMode));
  }, [darkMode]);

  // ── Backend URL ─────────────────────────────────────────────────────────────
  const handleBackendUrlSave = (url: string) => {
    localStorage.setItem('solar_backend_url', url.trim());
    setBackendUrl(url.trim());
  };

  // ── Log handlers ───────────────────────────────────────────────────────────
  const handleLiveLog = useCallback((log: LogEntry) => {
    setLogs((prev) => {
      const updated = [...prev, log].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      localStorage.setItem('solar_logger_logs', JSON.stringify(updated));
      return updated;
    });
  }, []);

  const handleAddLog = useCallback(
    async (newEntry: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string }) => {
      const log: LogEntry = {
        ...newEntry,
        id: `log-${Date.now()}`,
        timestamp: newEntry.timestamp || new Date().toISOString(),
      };
      const updated = [...logs, log].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      setLogs(updated);
      localStorage.setItem('solar_logger_logs', JSON.stringify(updated));
    },
    [logs]
  );

  const handleDeleteLog = useCallback(
    (id: string) => {
      const updated = logs.filter((l) => l.id !== id);
      setLogs(updated);
      localStorage.setItem('solar_logger_logs', JSON.stringify(updated));
    },
    [logs]
  );

  const handleClearLogs = useCallback(() => {
    setLogs([]);
    localStorage.setItem('solar_logger_logs', JSON.stringify([]));
  }, []);

  // ── Load cached logs on mount ─────────────────────────────────────────────
  useEffect(() => {
    const saved = localStorage.getItem('solar_logger_logs');
    if (saved) {
      try {
        setLogs(JSON.parse(saved));
      } catch {
        setLogs([]);
      }
    }
  }, []);

  // ── Simulated live refresh ─────────────────────────────────────────────────
  useEffect(() => {
    if (!autoRefresh) return;

    const interval = setInterval(() => {
      const now = new Date();
      const hour = now.getHours();
      const hourOffset = hour - 13;
      const solarFactor = Math.max(0, Math.exp(-Math.pow(hourOffset, 2) / 14));
      const voltageFluc = Math.sin(hour / 2) * 15 + Math.random() * 5;
      const solarVolts = solarFactor > 0 ? Math.round(320 + voltageFluc) : 0;
      const baseAmps = 10.5 * solarFactor;
      const solarAmps =
        solarFactor > 0 ? Math.max(0.1, Math.round((baseAmps + Math.random() * 0.4 - 0.2) * 100) / 100) : 0;
      const solarWatts = Math.round(solarVolts * solarAmps);
      const tempFactor = hour >= 11 && hour <= 15 ? 1.5 : 0.5;
      const efficiency =
        solarFactor > 0
          ? Number((96.2 - tempFactor - Math.random() * 0.8).toFixed(1))
          : 0;
      const inverterWatts = Math.round(solarWatts * (efficiency / 100));
      const inverterVolts = Math.round(240 + Math.sin(hour / 4) * 3 + Math.random() * 1.5);
      const inverterAmps =
        inverterWatts > 0
          ? Math.max(0.1, Math.round((inverterWatts / inverterVolts) * 100) / 100)
          : 0;
      const ambientTemp = 18 + Math.sin((hour - 8) / 3) * 8;
      const panelTemp = Math.round(ambientTemp + solarFactor * 25);

      let batterySoC: number | undefined;
      let gridFreq: number | undefined = Number((59.95 + Math.random() * 0.1).toFixed(2));
      let modeNotes = '';

      if (systemMode !== 'grid-tied') {
        batterySoC = Math.round(70 + Math.sin(hour / 6) * 20);
      }
      if (systemMode === 'off-grid') {
        gridFreq = undefined;
        modeNotes = `Off-grid telemetry. Battery SoC: ${batterySoC}%.`;
      } else if (systemMode === 'hybrid') {
        modeNotes = `Hybrid telemetry. Battery SoC: ${batterySoC}%.`;
      } else {
        modeNotes = `Grid-tied telemetry.`;
      }

      const newLiveLog: LogEntry = {
        id: `live-${Date.now()}`,
        timestamp: now.toISOString(),
        solarVolts,
        solarAmps,
        solarWatts,
        inverterVolts,
        inverterAmps,
        inverterWatts,
        efficiency,
        lossWatts: Math.max(0, solarWatts - inverterWatts),
        panelTemp,
        gridFreq,
        batterySoC,
        systemMode,
        weather: solarFactor > 0.6 ? 'sunny' : solarFactor > 0.2 ? 'cloudy' : 'overcast',
        notes: modeNotes,
      };

      handleLiveLog(newLiveLog);
    }, 5000);

    return () => clearInterval(interval);
  }, [autoRefresh, systemMode, handleLiveLog]);

  // ── Seed historical logs ───────────────────────────────────────────────────
  const handleImportSeedLogs = async () => {
    setSeeding(true);
    try {
      const seeded = await seedLogs();
      const updated = seeded.sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      setLogs(updated);
      localStorage.setItem('solar_logger_logs', JSON.stringify(updated));
    } catch (e) {
      console.error(e);
      alert('Failed to seed historical data. Verify backend connection.');
    } finally {
      setSeeding(false);
    }
  };

  // ── Export JSON ────────────────────────────────────────────────────────────
  const handleExportJSON = () => {
    if (logs.length === 0) return;
    const dataStr =
      'data:text/json;charset=utf-8,' +
      encodeURIComponent(JSON.stringify(logs, null, 2));
    const anchor = document.createElement('a');
    anchor.setAttribute('href', dataStr);
    anchor.setAttribute(
      'download',
      `solar_logger_backup_${new Date().toISOString().split('T')[0]}.json`
    );
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  // ── PDF report (abbreviated for space) ────────────────────────────────────
  const handleDownloadPDFReport = () => {
    if (logs.length === 0) return;
    const doc = new jsPDF();
    doc.setFillColor(17, 19, 24);
    doc.rect(0, 0, 210, 42, 'F');
    doc.setFillColor(234, 179, 8);
    doc.rect(0, 42, 210, 2.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(22);
    doc.text('SUNNY SIDE UP', 14, 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(150, 150, 150);
    doc.text('PHOTOVOLTAIC ARRAY & GRID INVERTER TELEMETRY INDEX', 14, 25);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(234, 179, 8);
    doc.setFontSize(10);
    doc.text('V2.1 PRO', 196, 18, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(150, 150, 150);
    doc.setFontSize(8);
    doc.text(`REPORT GENERATED: ${new Date().toLocaleString()}`, 196, 25, { align: 'right' });
    doc.text(`SYSTEM TOPOLOGY: ${systemMode.toUpperCase()}`, 196, 31, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text('1. SYSTEM OVERVIEW', 14, 60);
    doc.line(14, 62, 196, 62);

    const stats = logs.reduce(
      (acc, l) => ({
        totalLogs: acc.totalLogs + 1,
        avgEfficiency: acc.avgEfficiency + l.efficiency,
        peakSolarWatts: Math.max(acc.peakSolarWatts, l.solarWatts),
      }),
      { totalLogs: 0, avgEfficiency: 0, peakSolarWatts: 0 }
    );
    const avgEff = stats.totalLogs > 0 ? stats.avgEfficiency / stats.totalLogs : 0;
    const totalKWh = logs.reduce((s, l) => s + l.solarWatts / 1000, 0) * (5 / 3600);

    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(`Mode: ${systemMode}`, 14, 70);
    doc.text(`Total Records: ${stats.totalLogs}`, 14, 76);
    doc.text(`Peak Solar: ${stats.peakSolarWatts} W`, 14, 82);
    doc.text(`Avg Efficiency: ${avgEff.toFixed(1)}%`, 14, 88);
    doc.text(
      `Est. Yield: $${(totalKWh * utilityRate).toFixed(2)} (${totalKWh.toFixed(2)} kWh)`,
      14, 94
    );

    doc.save('sunny-side-up-report.pdf');
  };

  // ── Computed stats ─────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    if (logs.length === 0) {
      return {
        totalLogs: 0,
        avgEfficiency: 0,
        avgSolarWatts: 0,
        avgInverterWatts: 0,
        peakSolarWatts: 0,
        peakInverterWatts: 0,
        peakSolarAmps: 0,
        peakInverterAmps: 0,
        totalLossWatts: 0,
        totalKWh: 0,
      };
    }
    const totalLogs = logs.length;
    const sum = logs.reduce(
      (acc, l) => ({
        eff: acc.eff + l.efficiency,
        solarW: acc.solarW + l.solarWatts,
        invW: acc.invW + l.inverterWatts,
        loss: acc.loss + l.lossWatts,
        peakSolar: Math.max(acc.peakSolar, l.solarWatts),
        peakInv: Math.max(acc.peakInv, l.inverterWatts),
        peakSA: Math.max(acc.peakSA, l.solarAmps),
        peakIA: Math.max(acc.peakIA, l.inverterAmps),
      }),
      { eff: 0, solarW: 0, invW: 0, loss: 0, peakSolar: 0, peakInv: 0, peakSA: 0, peakIA: 0 }
    );
    const avgEfficiency = sum.eff / totalLogs;
    const avgSolarWatts = sum.solarW / totalLogs;
    const avgInverterWatts = sum.invW / totalLogs;
    const totalLossWatts = sum.loss;
    const totalKWh = totalLogs * (avgSolarWatts / 1000) * (5 / 3600);
    return {
      totalLogs,
      avgEfficiency,
      avgSolarWatts,
      avgInverterWatts,
      peakSolarWatts: sum.peakSolar,
      peakInverterWatts: sum.peakInv,
      peakSolarAmps: sum.peakSA,
      peakInverterAmps: sum.peakIA,
      totalLossWatts,
      totalKWh,
    };
  }, [logs]);

  // ── Auth gate ──────────────────────────────────────────────────────────────
  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#0A0B0D] flex items-center justify-center">
        <RefreshCw size={24} className="text-yellow-500 animate-spin" />
      </div>
    );
  }

  if (!jwt || showSetup) {
    if (showSetup) return <Setup />;
    return <Login />;
  }

  // ── Tabs ───────────────────────────────────────────────────────────────────
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <BarChart3 size={13} /> },
    { id: 'history', label: 'History', icon: <Clock size={13} /> },
    { id: 'inverters', label: 'Inverters', icon: <Server size={13} /> },
    { id: 'ai', label: 'AI Analyst', icon: <Cpu size={13} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={13} /> },
    { id: 'hardware', label: 'Hardware', icon: <Cpu size={13} /> },
  ];

  const totalKWh = stats.totalKWh;

  return (
    <div className="min-h-screen bg-[#0A0B0D] text-white font-mono">
      {/* ── Top nav ── */}
      <header className="sticky top-0 z-50 bg-[#111318] border-b border-slate-800">
        <div className="max-w-screen-xl mx-auto px-4 flex items-center justify-between h-14">
          {/* Branding */}
          <div className="flex items-center gap-3">
            <span className="text-xl select-none">☀️</span>
            <div>
              <span className="text-xs font-bold tracking-widest uppercase">
                Sunny Side Up
              </span>
              <span className="hidden sm:inline text-[9px] text-slate-500 ml-2 uppercase tracking-widest">
                v2.1 PRO
              </span>
            </div>
          </div>

          {/* Tab nav */}
          <nav className="flex items-center gap-0.5 overflow-x-auto">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer ${
                  tab === t.id
                    ? 'bg-yellow-500/10 text-yellow-500 border border-yellow-500/20'
                    : 'text-slate-500 hover:text-slate-300 border border-transparent'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </nav>

          {/* User badge */}
          <div className="hidden md:flex items-center gap-2 text-[9px] text-slate-500">
            <Lock size={10} />
            <span className="uppercase">{user?.email}</span>
          </div>
        </div>
      </header>

      {/* ── Main content ── */}
      <main className="max-w-screen-xl mx-auto px-4 py-8 space-y-8">

        {/* ── Dashboard ── */}
        {tab === 'dashboard' && (
          <>
            {/* Quick stats bar */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#111318] border border-slate-800 p-4">
                <p className="text-[9px] text-slate-500 uppercase font-bold tracking-widest">Total Logs</p>
                <p className="text-2xl font-bold text-white mt-1">{stats.totalLogs.toLocaleString()}</p>
              </div>
              <div className="bg-[#111318] border border-slate-800 p-4">
                <p className="text-[9px] text-slate-500 uppercase font-bold tracking-widest">Peak Solar</p>
                <p className="text-2xl font-bold text-yellow-500 mt-1">{stats.peakSolarWatts.toLocaleString()} W</p>
              </div>
              <div className="bg-[#111318] border border-slate-800 p-4">
                <p className="text-[9px] text-slate-500 uppercase font-bold tracking-widest">Avg Efficiency</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1">{stats.avgEfficiency.toFixed(1)}%</p>
              </div>
              <div className="bg-[#111318] border border-slate-800 p-4">
                <p className="text-[9px] text-slate-500 uppercase font-bold tracking-widest">Est. Yield</p>
                <p className="text-2xl font-bold text-white mt-1">
                  ${(totalKWh * utilityRate).toFixed(2)}
                </p>
              </div>
            </div>

            {/* Dashboard live view */}
            <Dashboard logs={logs} onLiveLog={handleLiveLog} sseClient={sseClient} />

            {/* Manual log form + info */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-4 h-fit">
                <InverterForm systemMode={systemMode} onAddLog={handleAddLog} />
                <div className="mt-6 p-4 bg-[#111318] border border-slate-800 flex items-start gap-2.5">
                  <Info size={14} className="text-slate-500 mt-0.5 shrink-0" />
                  <div>
                    <h4 className="text-[10px] font-bold text-slate-300 uppercase">Conversion Physics</h4>
                    <p className="text-[9px] text-slate-500 uppercase leading-normal mt-1">
                      Inverters map DC from solar arrays to AC matching the utility grid. Conversion efficiency indicates minimal heat dissipation losses.
                    </p>
                  </div>
                </div>
              </div>
              <div className="lg:col-span-8 space-y-8">
                <AIAnalyst logs={logs} systemCapacityW={systemCapacityW} />
              </div>
            </div>

            {/* Log table */}
            <LogTable logs={logs} onDeleteLog={handleDeleteLog} onClearLogs={handleClearLogs} />
          </>
        )}

        {/* ── History ── */}
        {tab === 'history' && (
          <History
            allLogs={logs}
            onDeleteLog={handleDeleteLog}
            onClearLogs={handleClearLogs}
          />
        )}

        {/* ── Inverters ── */}
        {tab === 'inverters' && <InvertersPanel />}

        {/* ── AI Analyst ── */}
        {tab === 'ai' && (
          <AIAnalyst logs={logs} systemCapacityW={systemCapacityW} />
        )}

        {/* ── Settings ── */}
        {tab === 'settings' && (
          <div className="max-w-xl space-y-6">
            {/* Dark mode */}
            <div className="bg-[#111318] border border-slate-800 p-6">
              <h2 className="text-xs font-bold text-white uppercase tracking-widest mb-4">
                Appearance
              </h2>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  {darkMode ? <Moon size={14} className="text-yellow-500" /> : <Sun size={14} className="text-yellow-500" />}
                  <div>
                    <p className="text-xs text-white font-bold">Dark Mode</p>
                    <p className="text-[10px] text-slate-500">Toggle interface theme</p>
                  </div>
                </div>
                <button
                  onClick={() => setDarkMode(!darkMode)}
                  className={`w-12 h-6 rounded-full transition-all relative ${
                    darkMode ? 'bg-yellow-500' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${
                      darkMode ? 'left-7' : 'left-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Backend URL */}
            <div className="bg-[#111318] border border-slate-800 p-6">
              <h2 className="text-xs font-bold text-white uppercase tracking-widest mb-4 flex items-center gap-2">
                <Globe size={14} className="text-yellow-500" />
                Backend Connection
              </h2>
              <div className="space-y-3">
                <div>
                  <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
                    Backend URL
                  </label>
                  <input
                    type="url"
                    value={backendUrl}
                    onChange={(e) => setBackendUrl(e.target.value)}
                    placeholder="http://localhost:3000"
                    className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white placeholder:text-slate-600 px-4 py-3 focus:outline-none focus:border-yellow-500 font-mono"
                  />
                </div>
                <button
                  onClick={() => handleBackendUrlSave(backendUrl)}
                  className="bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-mono font-bold py-2.5 px-5 text-xs uppercase cursor-pointer transition-all"
                >
                  Save & Reconnect
                </button>
              </div>
              <p className="text-[9px] text-slate-600 mt-3 font-mono uppercase">
                Leave blank to use default: http://localhost:3000
              </p>
            </div>

            {/* System config */}
            <div className="bg-[#111318] border border-slate-800 p-6">
              <h2 className="text-xs font-bold text-white uppercase tracking-widest mb-4">
                System Configuration
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
                    System Mode
                  </label>
                  <select
                    value={systemMode}
                    onChange={(e) => {
                      const m = e.target.value as typeof systemMode;
                      setSystemMode(m);
                      localStorage.setItem('solar_logger_system_mode', m);
                    }}
                    className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white px-3 py-2.5 focus:outline-none focus:border-yellow-500"
                  >
                    <option value="grid-tied">Grid-Tied</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="off-grid">Off-Grid</option>
                  </select>
                </div>
                <div>
                  <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
                    System Capacity (W)
                  </label>
                  <input
                    type="number"
                    value={systemCapacityW}
                    onChange={(e) => setSystemCapacityW(Number(e.target.value))}
                    className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white px-3 py-2.5 focus:outline-none focus:border-yellow-500 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
                    Utility Rate ($/kWh)
                  </label>
                  <input
                    type="number"
                    step={0.01}
                    value={utilityRate}
                    onChange={(e) => {
                      const r = parseFloat(e.target.value);
                      setUtilityRate(r);
                      localStorage.setItem('solar_logger_utility_rate', String(r));
                    }}
                    className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white px-3 py-2.5 focus:outline-none focus:border-yellow-500 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Data management */}
            <div className="bg-[#111318] border border-slate-800 p-6">
              <h2 className="text-xs font-bold text-white uppercase tracking-widest mb-4">
                Data Management
              </h2>
              <div className="space-y-3">
                <button
                  onClick={handleImportSeedLogs}
                  disabled={seeding}
                  className="w-full bg-yellow-500/10 hover:bg-yellow-500/20 border border-yellow-500/20 text-yellow-500 font-mono font-bold py-3 text-xs uppercase flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                >
                  <Database size={12} className={seeding ? 'animate-spin' : ''} />
                  {seeding ? 'Importing...' : 'Import 48h Seed Data'}
                </button>
                <button
                  onClick={handleExportJSON}
                  disabled={logs.length === 0}
                  className="w-full bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 text-emerald-400 font-mono font-bold py-3 text-xs uppercase flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                >
                  <Download size={12} />
                  Export JSON
                </button>
                <button
                  onClick={handleDownloadPDFReport}
                  disabled={logs.length === 0}
                  className="w-full bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 text-blue-400 font-mono font-bold py-3 text-xs uppercase flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                >
                  <FileText size={12} />
                  Download PDF Report
                </button>
                <div className="flex items-center gap-3 pt-2">
                  <button
                    onClick={() => setAutoRefresh(!autoRefresh)}
                    className={`flex-1 py-3 text-xs font-mono font-bold uppercase flex items-center justify-center gap-2 transition-all border ${
                      autoRefresh
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    <RefreshCw size={11} className={autoRefresh ? 'animate-spin' : ''} />
                    {autoRefresh ? 'Live Sim Active' : 'Start Live Sim'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Hardware ── */}
        {tab === 'hardware' && <HardwareIntegration />}

      </main>
    </div>
  );
}
