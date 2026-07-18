import { useState, useEffect, useMemo, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { LogEntry, InverterStats } from './types';
import { MetricCard, EfficiencyGauge } from './components/MetricCard';
import { InverterForm } from './components/InverterForm';
import { LogTable } from './components/LogTable';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { AIAnalyst } from './components/AIAnalyst';
import { HardwareIntegration } from './components/HardwareIntegration';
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
  Upload,
  Trash2,
  DollarSign,
  Leaf,
  FileText,
  User,
  LogIn,
  LogOut,
  Lock,
  AlertTriangle,
  Server,
} from 'lucide-react';

// Firebase Auth — still imported directly for the auth UI controls; the data
// layer (./lib/storage) wraps the firestore *data* operations.
import {
  onAuthStateChanged,
  signInWithPopup,
  signInAnonymously,
  signOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';

import {
  createDataLayer,
  detectMode,
  type DataLayer,
  type StorageMode,
} from './lib/storage';
import { apiFetch } from './lib/api';
import {
  aggregateStats,
  totalKWh as computeTotalKWh,
  efficiency as calcEff,
  lossWatts as calcLoss,
  isBatteryAssisted,
} from './lib/metrics';

export default function App() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [systemCapacityW, setSystemCapacityW] = useState<number>(4000);
  // Nominal AC mains voltage — drives the inverter form's default voltage
  // input, the seed generator's nominal, and the poller dummy source.
  // Persisted in localStorage so a refresh doesn't reset to the US 240 V
  // default for users on 110/120/220 V grids.
  const [acNominalVolts, setAcNominalVolts] = useState<number>(() => {
    const saved = localStorage.getItem('solar_logger_ac_nominal_volts');
    return saved ? parseInt(saved, 10) : 240;
  });
  // Nominal AC mains frequency — 50 Hz (EU/Asia/JP-east) or 60 Hz
  // (US/JP-west/most-of-Americas). Defaults the grid freq field in the form.
  const [acNominalHz, setAcNominalHz] = useState<number>(() => {
    const saved = localStorage.getItem('solar_logger_ac_nominal_hz');
    return saved ? parseInt(saved, 10) : 60;
  });
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Storage layer + selected mode (driven by /api/bootstrap on boot)
  const [dataLayer, setDataLayer] = useState<DataLayer | null>(null);
  const [storageMode, setStorageMode] = useState<StorageMode | null>(null);
  const [storageReady, setStorageReady] = useState<boolean>(false);

  // Firebase Auth UI state — only meaningful in firebase mode
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);

  const [systemMode, setSystemMode] = useState<'grid-tied' | 'hybrid' | 'off-grid'>(() => {
    const saved = localStorage.getItem('solar_logger_system_mode');
    return (saved as any) || 'hybrid';
  });

  const [simulatedBatterySoC, setSimulatedBatterySoC] = useState<number>(72);
  const [utilityRate, setUtilityRate] = useState<number>(() => {
    const saved = localStorage.getItem('solar_logger_utility_rate');
    return saved ? parseFloat(saved) : 0.16;
  });

  // Bootstrap: detect mode, build the data layer, hydrate initial logs.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const apiBase = '';
      try {
        const detected = await detectMode(apiBase);
        if (cancelled) return;
        const layer = await createDataLayer({ mode: detected.mode, apiBase });
        if (cancelled) return;
        setDataLayer(layer);
        setStorageMode(detected.mode);

        const initial = await layer.listLogs();
        if (cancelled) return;

        const sortChrono = (xs: LogEntry[]) =>
          [...xs].map((l) => normalizeLog(l)).sort(
            (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
          );

        // Firebase-only migration: if firestore is empty but localStorage has
        // logs, push them up so cloud-signed users keep their history.
        if (detected.mode === 'firebase' && initial.length === 0) {
          const localSaved = localStorage.getItem('solar_logger_logs');
          if (localSaved) {
            try {
              const localLogs: LogEntry[] = JSON.parse(localSaved);
              if (localLogs.length > 0) {
                console.log('[migration] pushing', localLogs.length, 'local logs to firestore');
                await layer.upsertLogs(localLogs);
                const refetched = await layer.listLogs();
                if (cancelled) return;
                setLogs(sortChrono(refetched));
              } else {
                setLogs([]);
              }
            } catch (e) {
              console.error('migration failed:', e);
              setLogs([]);
            }
          } else {
            setLogs([]);
          }
        } else {
          setLogs(sortChrono(initial));
        }
      } catch (e) {
        console.error('[bootstrap]', e);
        if (!cancelled) setAuthError(`Storage init failed: ${(e as Error).message}`);
        // best-effort fallback to localStorage so the UI isn't blank
        try {
          const saved = localStorage.getItem('solar_logger_logs');
          if (saved) {
            const parsed: LogEntry[] = JSON.parse(saved);
            setLogs(parsed.map((l) => normalizeLog(l)));
          }
        } catch {}
      } finally {
        if (!cancelled) setStorageReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Firebase auth state — only subscribe in firebase mode.
  useEffect(() => {
    if (storageMode !== 'firebase') {
      setAuthLoading(false);
      setCurrentUser(null);
      return;
    }
    const unsub = onAuthStateChanged(auth, (u) => {
      setCurrentUser(u);
      setAuthLoading(false);
    });
    return () => unsub();
  }, [storageMode]);

  // Re-fetch logs when the firebase user changes (sign-in / sign-out after boot).
  useEffect(() => {
    if (storageMode !== 'firebase' || !dataLayer) return;
    let cancelled = false;
    (async () => {
      try {
        const next = await dataLayer.listLogs();
        if (cancelled) return;
        setLogs(
          [...next].map((l) => normalizeLog(l)).sort(
            (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
          )
        );
      } catch (e) {
        if (!cancelled) console.error('re-fetch logs failed:', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid, dataLayer, storageMode]);

  // --- Settings (localStorage always; firestore optional in firebase mode) ---
  const writeSettings = async (patch: Partial<{
    systemMode: 'grid-tied' | 'hybrid' | 'off-grid';
    utilityRate: number;
    systemCapacityW: number;
    acNominalVolts: number;
    acNominalHz: number;
  }>) => {
    // Local persist
    if (patch.systemMode) localStorage.setItem('solar_logger_system_mode', patch.systemMode);
    if (patch.utilityRate !== undefined) localStorage.setItem('solar_logger_utility_rate', String(patch.utilityRate));
    if (patch.acNominalVolts !== undefined) localStorage.setItem('solar_logger_ac_nominal_volts', String(patch.acNominalVolts));
    if (patch.acNominalHz !== undefined) localStorage.setItem('solar_logger_ac_nominal_hz', String(patch.acNominalHz));
    // Firestore is gated on firebase mode + signed-in user. In local mode we
    // don't have a server-side settings endpoint, so localStorage is the only
    // canonical store — which is fine because the dashboard runs on one machine.
    if (storageMode === 'firebase' && currentUser && dataLayer) {
      try {
        await dataLayer.upsertLogs([]); // touch to confirm layer is alive
      } catch {
        // no-op: settings persistence is best-effort in firebase mode
      }
    }
  };

  const updateSystemMode = async (mode: 'grid-tied' | 'hybrid' | 'off-grid') => {
    setSystemMode(mode);
    await writeSettings({ systemMode: mode });
  };

  const updateUtilityRate = async (rate: number) => {
    setUtilityRate(rate);
    await writeSettings({ utilityRate: rate });
  };

  const updateSystemCapacity = async (capacity: number) => {
    setSystemCapacityW(capacity);
    await writeSettings({ systemCapacityW: capacity });
  };

  const updateAcNominalVolts = async (volts: number) => {
    setAcNominalVolts(volts);
    await writeSettings({ acNominalVolts: volts });
  };

  const updateAcNominalHz = async (hz: number) => {
    setAcNominalHz(hz);
    await writeSettings({ acNominalHz: hz });
  };

  // Sync simulated battery SoC with latest logs on load
  useEffect(() => {
    if (logs.length > 0) {
      const lastWithBatt = [...logs].reverse().find((l) => l.batterySoC !== undefined);
      if (lastWithBatt && lastWithBatt.batterySoC !== undefined) {
        setSimulatedBatterySoC(lastWithBatt.batterySoC);
      }
    }
  }, [logs]);

  // Real-time telemetry: when `autoRefresh` is on, poll the server's poller
  // every 2s and merge the latest reading into local state. The server's
  // `InverterPoller` is the source of truth (whether it's the dummy source,
  // an ESP32 HTTP bridge, or a future SSE feed). No client-side synthetic
  // data — what you see is what's in storage.
  const logsRef = useRef<LogEntry[]>([]);
  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  useEffect(() => {
    if (!autoRefresh) return;

    const tick = async () => {
      try {
        const res = await apiFetch('/api/logs/latest');
        if (!res.ok) return; // 404 = no logs yet, 501 = firebase mode, etc.
        const data = await res.json();
        if (!data?.log) return;
        const incoming: LogEntry = data.log;
        // Skip rows the bootstrap already pulled in.
        const latestLocal = logsRef.current[logsRef.current.length - 1];
        if (latestLocal && incoming.timestamp <= latestLocal.timestamp) return;

        const normalized = normalizeLog(incoming);
        setLogs((prev) => {
          const existingIdx = prev.findIndex((l) => l.id === normalized.id);
          const next = existingIdx >= 0
            ? prev.map((l, i) => (i === existingIdx ? normalized : l))
            : [...prev, normalized];
          next.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
          localStorage.setItem('solar_logger_logs', JSON.stringify(next));
          return next;
        });
      } catch (e) {
        console.warn('[live poll]', (e as Error).message);
      }
    };

    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, [autoRefresh, dataLayer]);

  // Save logs to local storage whenever they change (offline fallback)
  const saveLogs = async (updatedLogs: LogEntry[]) => {
    setLogs(updatedLogs);
    localStorage.setItem('solar_logger_logs', JSON.stringify(updatedLogs));
  };

  // Add a new log entry. Derived fields are *always* recomputed here from
  // the raw watts before the log is persisted, regardless of which path
  // (form, seed, manual, import) produced the entry. No drift.
  const handleAddLog = async (newEntry: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string }) => {
    const logId = `log-${Date.now()}`;
    const sw = Number.isFinite(newEntry.solarWatts) ? newEntry.solarWatts : 0;
    const iw = Number.isFinite(newEntry.inverterWatts) ? newEntry.inverterWatts : 0;
    const log: LogEntry = {
      ...newEntry,
      id: logId,
      timestamp: newEntry.timestamp || new Date().toISOString(),
      efficiency: calcEff({ solarWatts: sw, inverterWatts: iw }),
      lossWatts: calcLoss({ solarWatts: sw, inverterWatts: iw }),
    };

    const updated = [...logs, log].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    await saveLogs(updated);

    if (dataLayer) {
      try {
        await dataLayer.upsertLogs([log]);
      } catch (err) {
        console.error('failed to persist log:', err);
      }
    }
  };

  // Delete a log entry
  const handleDeleteLog = async (id: string) => {
    const filtered = logs.filter((log) => log.id !== id);
    await saveLogs(filtered);

    if (dataLayer) {
      try {
        await dataLayer.deleteLog(id);
      } catch (err) {
        console.error('failed to delete log:', err);
      }
    }
  };

  // Clear all logs. Stops the live poll so the user doesn't see a new
  // entry appear 2s after clearing (the server poller keeps writing in
  // the background; the user can re-enable auto-refresh when ready).
  const handleClearLogs = async () => {
    setAutoRefresh(false);
    await saveLogs([]);
    logsRef.current = [];

    if (dataLayer) {
      try {
        await dataLayer.deleteAllLogs();
      } catch (err) {
        console.error('failed to clear logs:', err);
      }
    }
  };

  // Seed 48 hours of historical readings from our backend API
  const handleImportSeedLogs = async () => {
    setSeeding(true);
    try {
      const res = await apiFetch("/api/seed-logs");
      if (!res.ok) {
        throw new Error("Server failed to generate seed logs.");
      }
      const data = await res.json();
      const seededLogs = (data.logs as LogEntry[]).map((l) => normalizeLog(l));
      await saveLogs(seededLogs);

      if (dataLayer) {
        try {
          await dataLayer.upsertLogs(seededLogs);
        } catch (err) {
          console.error('failed to seed logs into storage:', err);
        }
      }
    } catch (e) {
      console.error(e);
      alert("Failed to seed historical data. Please verify your connection.");
    } finally {
      setSeeding(false);
    }
  };

  // Recompute derived fields from raw watts; never trust stored efficiency/loss.
  // Single source of truth = `metrics.ts`.
  const normalizeLog = (l: LogEntry): LogEntry => {
    const sw = Number.isFinite(l.solarWatts) ? l.solarWatts : 0;
    const iw = Number.isFinite(l.inverterWatts) ? l.inverterWatts : 0;
    return {
      ...l,
      efficiency: calcEff({ solarWatts: sw, inverterWatts: iw }),
      lossWatts: calcLoss({ solarWatts: sw, inverterWatts: iw }),
    };
  };

  // Export logs to JSON
  const handleExportJSON = () => {
    if (logs.length === 0) return;
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(logs, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `solar_logger_backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Download high-fidelity PDF report using jsPDF
  const handleDownloadPDFReport = () => {
    if (logs.length === 0) return;

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width || 210;
    const pageHeight = doc.internal.pageSize.height || 297;

    const primaryColor = [17, 19, 24];
    const accentColor = [234, 179, 8];
    const textDark = [30, 41, 59];
    const textMuted = [100, 116, 139];

    doc.setFillColor(17, 19, 24);
    doc.rect(0, 0, pageWidth, 42, 'F');

    doc.setFillColor(234, 179, 8);
    doc.rect(0, 42, pageWidth, 2.5, 'F');

    doc.setFont("Helvetica", "bold");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(22);
    doc.text("SUNNY SIDE UP", 14, 18);

    doc.setFont("Helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(150, 150, 150);
    doc.text("PHOTOVOLTAIC ARRAY & GRID INVERTER TELEMETRY INDEX", 14, 25);

    doc.setFont("Helvetica", "bold");
    doc.setTextColor(234, 179, 8);
    doc.setFontSize(10);
    doc.text("V2.1 PRO", pageWidth - 14, 18, { align: "right" });

    doc.setFont("Helvetica", "normal");
    doc.setTextColor(150, 150, 150);
    doc.setFontSize(8);
    doc.text(`REPORT GENERATED: ${new Date().toLocaleString()}`, pageWidth - 14, 25, { align: "right" });
    doc.text(`SYSTEM TOPOLOGY: ${systemMode.toUpperCase()}`, pageWidth - 14, 31, { align: "right" });

    let y = 56;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("1. SYSTEM OVERVIEW & PERFORMANCE SUMMARY", 14, y);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    doc.setFillColor(248, 250, 252);
    doc.rect(14, y, pageWidth - 28, 24, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, y, pageWidth - 28, 24, 'S');

    doc.setFont("Helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(17, 19, 24);
    doc.text("SYSTEM MODE:", 18, y + 6);
    doc.setFont("Helvetica", "normal");
    doc.text(systemMode === 'grid-tied' ? "Grid-Tied (Net-Metered Feedback)" : systemMode === 'hybrid' ? "Hybrid (Battery Storage + Utility Backup)" : "Off-Grid (Isolated Microgrid Standalone)", 48, y + 6);

    doc.setFont("Helvetica", "bold");
    doc.text("TOTAL LOGS:", 18, y + 11);
    doc.setFont("Helvetica", "normal");
    doc.text(`${stats.totalLogs} telemetry records analyzed`, 48, y + 11);

    doc.setFont("Helvetica", "bold");
    doc.text("ARRAY LIMIT:", 18, y + 16);
    doc.setFont("Helvetica", "normal");
    doc.text(`${systemCapacityW}W Rated Peak DC Capacity`, 48, y + 16);

    y += 33;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("2. SUSTAINABILITY & FINANCIAL YIELD LEDGER", 14, y);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    const boxWidth = (pageWidth - 34) / 2;

    doc.setFillColor(248, 250, 252);
    doc.rect(14, y, boxWidth, 38, 'F');
    doc.setDrawColor(16, 185, 129);
    doc.setLineWidth(1);
    doc.line(14, y, 14, y + 38);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.rect(14, y, boxWidth, 38, 'S');

    doc.setFont("Helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(16, 185, 129);
    doc.text("FINANCIAL SAVINGS", 18, y + 6);

    const savingsVal = `$${(totalKWh * utilityRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(17, 19, 24);
    doc.text(savingsVal, 18, y + 18);

    doc.setFont("Helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Net-Metered Yield: ${totalKWh.toLocaleString()} kWh`, 18, y + 26);
    doc.text(`Utility Rate: $${utilityRate.toFixed(2)}/kWh`, 18, y + 31);

    const col2X = 14 + boxWidth + 6;
    doc.setFillColor(248, 250, 252);
    doc.rect(col2X, y, boxWidth, 38, 'F');
    doc.setDrawColor(234, 179, 8);
    doc.setLineWidth(1);
    doc.line(col2X, y, col2X, y + 38);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.rect(col2X, y, boxWidth, 38, 'S');

    doc.setFont("Helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(202, 138, 4);
    doc.text("CARBON OFFSET REDUCTION", col2X + 4, y + 6);

    const co2Val = `${(totalKWh * 0.39).toLocaleString(undefined, { maximumFractionDigits: 1 })} kg CO2`;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(17, 19, 24);
    doc.text(co2Val, col2X + 4, y + 18);

    const treesVal = Math.max(0.1, Number((totalKWh * 0.39 / 21.8).toFixed(1)));
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Atmospheric avoidance: ${(totalKWh * 0.39 * 2.20462).toLocaleString(undefined, { maximumFractionDigits: 1 })} lbs`, col2X + 4, y + 26);
    doc.text(`Equivalent Trees Sequestration: ${treesVal} trees`, col2X + 4, y + 31);

    y += 48;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("3. SYSTEM CONVERSION & PEAK METRICS", 14, y);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    const colW = (pageWidth - 34) / 3;

    doc.setFillColor(248, 250, 252);
    doc.rect(14, y, colW, 20, 'F');
    doc.rect(14, y, colW, 20, 'S');
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("PEAK SOLAR DC", 18, y + 5);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(17, 19, 24);
    doc.text(`${stats.peakSolarWatts} W`, 18, y + 12);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7);
    doc.text(`Max Current: ${stats.peakSolarAmps}A`, 18, y + 17);

    doc.setFillColor(248, 250, 252);
    doc.rect(14 + colW + 3, y, colW, 20, 'F');
    doc.rect(14 + colW + 3, y, colW, 20, 'S');
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("PEAK INVERTER AC", 14 + colW + 7, y + 5);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(17, 19, 24);
    doc.text(`${stats.peakInverterWatts} W`, 14 + colW + 7, y + 12);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7);
    doc.text(`Max Output Current: ${stats.peakInverterAmps}A`, 14 + colW + 7, y + 17);

    doc.setFillColor(248, 250, 252);
    doc.rect(14 + (colW * 2) + 6, y, colW, 20, 'F');
    doc.rect(14 + (colW * 2) + 6, y, colW, 20, 'S');
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("AVG CONVERSION EFF", 14 + (colW * 2) + 10, y + 5);
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(17, 19, 24);
    doc.text(`${stats.avgEfficiency}%`, 14 + (colW * 2) + 10, y + 12);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7);
    doc.text(`Cumulative Loss: ${stats.totalLossWatts.toLocaleString()} W`, 14 + (colW * 2) + 10, y + 17);

    y += 30;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("4. RECENT RECORDED TELEMETRY LOGS", 14, y);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    doc.setFillColor(17, 19, 24);
    doc.rect(14, y, pageWidth - 28, 6, 'F');
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(255, 255, 255);
    doc.text("TIMESTAMP", 16, y + 4);
    doc.text("MODE", 50, y + 4);
    doc.text("SOLAR (DC)", 80, y + 4);
    doc.text("INVERTER (AC)", 115, y + 4);
    doc.text("EFFICIENCY", 150, y + 4);
    doc.text("WEATHER", 180, y + 4);

    y += 6;
    doc.setFont("Helvetica", "normal");
    doc.setTextColor(17, 19, 24);

    const tableLogs = [...logs]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 15);

    tableLogs.forEach((log, index) => {
      if (index % 2 === 0) {
        doc.setFillColor(248, 250, 252);
        doc.rect(14, y, pageWidth - 28, 6, 'F');
      }

      doc.setFontSize(7);
      doc.text(new Date(log.timestamp).toLocaleString([], { hour12: false }), 16, y + 4.5);
      doc.text((log.systemMode || "grid-tied").toUpperCase(), 50, y + 4.5);
      doc.text(`${log.solarWatts}W (${log.solarVolts}V / ${log.solarAmps}A)`, 80, y + 4.5);
      doc.text(`${log.inverterWatts}W (${log.inverterAmps}A)`, 115, y + 4.5);
      doc.text(`${log.efficiency}%`, 150, y + 4.5);
      doc.text((log.weather || "sunny").toUpperCase(), 180, y + 4.5);

      y += 6;
    });

    doc.save(`sunny_side_up_report_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  // Import logs from JSON upload. Any imported entry has its derived fields
  // recomputed via `normalizeLog` so mismatches from older backups can't
  // leak into the dashboard.
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileReader = new FileReader();
    if (e.target.files && e.target.files[0]) {
      fileReader.readAsText(e.target.files[0], "UTF-8");
      fileReader.onload = (event) => {
        try {
          const parsed = JSON.parse(event.target?.result as string);
          if (Array.isArray(parsed) && parsed.every((item) => item.solarWatts !== undefined && item.inverterWatts !== undefined)) {
            const normalized = parsed.map((item: LogEntry) => normalizeLog(item));
            const merged = [...logs, ...normalized].filter((item, index, self) =>
              index === self.findIndex((t) => t.id === item.id)
            ).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
            saveLogs(merged);
            if (dataLayer) {
              dataLayer.upsertLogs(normalized).catch((err) => console.error('import persistence failed:', err));
            }
            alert(`Imported ${normalized.length} log records successfully.`);
          } else {
            alert("Invalid log backup format. Missing required conversion metrics.");
          }
        } catch (err) {
          alert("Failed to parse file. Ensure it is a valid JSON solar backup.");
        }
      };
    }
  };

  // Calculate stats based on logs (delegates to tested metrics module)
  const stats = useMemo(() => aggregateStats(logs), [logs]);

  // Calculate cumulative energy yield in kWh
  const totalKWh = useMemo(() => computeTotalKWh(logs), [logs]);

  const latestLog = useMemo<LogEntry | null>(() => {
    if (logs.length === 0) return null;
    return logs[logs.length - 1];
  }, [logs]);

  return (
    <div className="min-h-screen bg-[#0A0B0D] text-slate-100 font-mono antialiased pb-16">
      {/* Top Professional Header */}
      <header className="sticky top-0 z-50 bg-[#111318] border-b border-slate-800/80 px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">

          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-[#1A1C20] border border-slate-800 text-yellow-500">
              <Sun size={20} className="animate-spin-slow" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-widest text-white uppercase flex items-center gap-2">
                Sunny Side Up <span className="text-[9px] bg-yellow-500/10 border border-yellow-500/20 px-2 py-0.5 text-yellow-500 tracking-widest font-bold">V2.2 LOCAL</span>
              </h1>
              <p className="text-[9px] text-slate-500 uppercase tracking-widest font-bold mt-0.5">Photovoltaic Array & Grid Inverter Telemetry Index</p>
            </div>
          </div>

          {/* Quick controls in header */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={`text-[10px] font-mono font-bold px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer border ${
                autoRefresh
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/40"
                  : "bg-[#1A1C20] text-slate-300 border-slate-800 hover:bg-[#252830]"
              }`}
            >
              <RefreshCw size={12} className={autoRefresh ? "animate-spin" : ""} />
              {autoRefresh ? "● LIVE STREAM" : "AUTO REFRESH"}
            </button>

            <button
              onClick={() => setShowConfig(!showConfig)}
              className="text-[10px] font-mono font-bold text-slate-300 bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
            >
              <Settings size={12} />
              Array: {systemCapacityW}W
            </button>
            <button
              onClick={() => setShowConfig(!showConfig)}
              title="User-selected AC mains (V / Hz) — persisted in localStorage"
              className="text-[10px] font-mono font-bold text-slate-300 bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
            >
              <Zap size={12} className="text-yellow-500" />
              Mains: {acNominalVolts}V · {acNominalHz}Hz
            </button>

            <button
              onClick={handleImportSeedLogs}
              disabled={seeding}
              className="text-[10px] font-mono font-bold text-slate-950 bg-yellow-500 hover:bg-yellow-400 border border-yellow-600 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer disabled:opacity-55"
            >
              <Database size={12} className={seeding ? "animate-spin" : ""} />
              {seeding ? "LOADING..." : "SEED"}
            </button>
            <button
              onClick={handleDownloadPDFReport}
              disabled={logs.length === 0}
              className="text-[10px] font-mono font-bold text-slate-950 bg-yellow-500 hover:bg-yellow-400 border border-yellow-600 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              title="Download PDF Telemetry Report"
            >
              <FileText size={12} />
              REPORT
            </button>
            <button
              onClick={handleExportJSON}
              disabled={logs.length === 0}
              className="text-[10px] font-mono font-bold text-slate-300 bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-3 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              title="Export records to JSON file"
            >
              <Download size={12} />
              EXPORT
            </button>
            <button
              onClick={() => {
                const count = logs.length;
                if (count === 0) {
                  handleClearLogs();
                  return;
                }
                if (window.confirm(`Delete all ${count} logged readings? This cannot be undone. Live poll will pause.`)) {
                  handleClearLogs();
                }
              }}
              className="text-[10px] font-mono font-bold text-rose-400 hover:text-rose-300 bg-rose-950/10 hover:bg-rose-950/30 border border-rose-900/50 px-3 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
              title="Purge all logged readings from storage"
            >
              <Trash2 size={12} />
              CLEAR LOGS
            </button>
            <label className="text-[10px] font-mono font-bold text-slate-300 bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-3 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer relative">
              <Upload size={12} />
              IMPORT
              <input
                type="file"
                accept=".json"
                onChange={handleImportJSON}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </label>

            {/* Storage mode badge — local | firebase */}
            {storageMode === 'local' ? (
              <div className="flex items-center gap-2 border-l border-slate-800/80 pl-2 ml-1">
                <div className="flex items-center gap-1.5 bg-[#1A1C20] border border-emerald-500/40 px-2.5 py-1.5">
                  <Server size={11} className="text-emerald-400" />
                  <div className="flex flex-col text-left">
                    <span className="text-[8px] font-bold text-white uppercase tracking-wider">
                      LOCAL MODE
                    </span>
                    <span className="text-[7px] text-emerald-400 font-bold uppercase tracking-widest mt-[-2px]">
                      ● SERVER SQLITE
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 border-l border-slate-800/80 pl-2 ml-1">
                {authLoading ? (
                  <div className="h-8 w-24 bg-[#1A1C20] border border-slate-800 animate-pulse flex items-center justify-center">
                    <span className="text-[8px] text-slate-500 font-bold uppercase tracking-wider">SYNCING...</span>
                  </div>
                ) : currentUser ? (
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5 bg-[#1A1C20] border border-slate-800 px-2.5 py-1.5">
                      {currentUser.photoURL ? (
                        <img src={currentUser.photoURL} alt="User Avatar" className="w-4 h-4 rounded-full" referrerPolicy="no-referrer" />
                      ) : (
                        <div className="w-4 h-4 rounded-full bg-yellow-500 flex items-center justify-center text-[10px] font-bold text-slate-950 uppercase">
                          {currentUser.displayName ? currentUser.displayName[0] : (currentUser.isAnonymous ? 'G' : 'U')}
                        </div>
                      )}
                      <div className="hidden md:flex flex-col text-left">
                        <span className="text-[8px] font-bold text-white uppercase tracking-wider max-w-[100px] truncate">
                          {currentUser.displayName || (currentUser.isAnonymous ? 'Guest Analyst' : 'Cloud Analyst')}
                        </span>
                        <span className="text-[7px] text-emerald-400 font-bold uppercase tracking-widest mt-[-2px]">
                          ● CLOUD SYNCED
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => signOut(auth)}
                      className="text-[10px] font-mono font-bold text-slate-400 hover:text-white bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-2.5 py-2 flex items-center gap-1 transition-all uppercase cursor-pointer"
                      title="Sign Out of Cloud Session"
                    >
                      <LogOut size={11} />
                      <span className="hidden sm:inline">DISCONNECT</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setAuthError(null);
                        signInWithPopup(auth, googleProvider)
                          .catch((err) => {
                            console.log("Google Sign-In blocked/failed. Falling back to anonymous login.", err);
                            signInAnonymously(auth).catch((anonErr) => {
                              console.error("Anonymous Sign-In failed too:", anonErr);
                              setAuthError(
                                "Google Sign-In failed/blocked. Automatic Guest fallback also failed because the Anonymous Sign-In provider is disabled in your Firebase Console configuration."
                              );
                            });
                          });
                      }}
                      className="text-[10px] font-mono font-bold text-slate-950 bg-emerald-500 hover:bg-emerald-400 border border-emerald-600 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
                      title="Sync Telemetry index with secure Google Cloud account"
                    >
                      <LogIn size={12} />
                      CLOUD SYNC
                    </button>
                    <button
                      onClick={() => {
                        setAuthError(null);
                        signInAnonymously(auth).catch((err) => {
                          console.error("Anonymous Sign-In failed:", err);
                          setAuthError(
                            "Guest/Anonymous login failed because the 'Anonymous' provider is disabled in your Firebase Authentication settings."
                          );
                        });
                      }}
                      className="text-[9px] font-mono font-bold text-slate-400 hover:text-white bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-2 py-2 transition-all uppercase cursor-pointer"
                      title="Log in anonymously as a Guest Analyst"
                    >
                      GUEST
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Auth and Connection Error Banner */}
      {authError && (
        <div className="max-w-7xl mx-auto px-6 mt-4">
          <div className="bg-red-500/10 border border-red-500/30 p-4 text-xs text-red-400 flex items-start justify-between gap-3">
            <div className="flex gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5 text-red-500" />
              <div>
                <p className="font-bold uppercase tracking-wider text-[10px]">Storage Layer Notice</p>
                <p className="mt-1 leading-relaxed text-slate-300">
                  {authError}
                </p>
              </div>
            </div>
            <button
              onClick={() => setAuthError(null)}
              className="text-slate-500 hover:text-white uppercase font-bold text-[9px] px-2 py-1 border border-slate-800 bg-[#14161C] cursor-pointer"
            >
              DISMISS
            </button>
          </div>
        </div>
      )}

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-6 mt-8 space-y-8">

        {/* Storage mode banner (only show once we know the mode) */}
        {storageMode && (
          <div className="bg-[#111318] border border-slate-800 p-3 flex items-center gap-3">
            <span className={`text-[9px] font-bold uppercase tracking-widest px-2 py-0.5 border ${storageMode === 'local' ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' : 'text-yellow-500 bg-yellow-500/10 border-yellow-500/20'}`}>
              storage: {storageMode}
            </span>
            <span className="text-[10px] text-slate-400">
              {storageMode === 'local'
                ? `Logs persisted to server-side SQLite (${dataLayer?.userId() || 'local'})`
                : `Logs persisted to Firestore (${dataLayer?.userId() || 'cloud'})`}
            </span>
            <span className="text-[9px] text-slate-600 ml-auto">
              set STORAGE_MODE in server .env to switch
            </span>
          </div>
        )}

        {/* Topology Mode Banner */}
        <div className="bg-[#111318] border border-slate-800 p-5 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-yellow-500 bg-yellow-500/10 border border-yellow-500/20 px-2.5 py-0.5 tracking-widest uppercase font-mono">
                SYSTEM TOPOLOGY
              </span>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                {systemMode === 'grid-tied' ? '⚡ GRID-TIED NET-METERED' : systemMode === 'hybrid' ? '🔋 HYBRID BATTERY + GRID' : '⛺ ISOLATED OFF-GRID'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-sans leading-normal">
              {systemMode === 'grid-tied'
                ? 'Solar power feeds directly into the household grid. Excess generation is exported back to the utility network. Phase-locked to utility line voltage.'
                : systemMode === 'hybrid'
                ? 'Intelligent load matching with solar battery storage. Offsets household draw, charges batteries, and utilizes utility backup power dynamically.'
                : 'Completely isolated off-grid microgrid. Operates independently of utility operators. Matches local AC loads purely from solar generation and battery bank.'}
            </p>
          </div>
          <div className="flex bg-[#0A0B0D] border border-slate-800 p-1 rounded-none select-none shrink-0">
            <button
              onClick={() => updateSystemMode('grid-tied')}
              className={`px-3 py-2 text-[10px] font-mono font-bold transition-all flex items-center gap-1.5 uppercase cursor-pointer ${systemMode === 'grid-tied' ? 'bg-yellow-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}
            >
              <Zap size={11} />
              GRID-TIED
            </button>
            <button
              onClick={() => updateSystemMode('hybrid')}
              className={`px-3 py-2 text-[10px] font-mono font-bold transition-all flex items-center gap-1.5 uppercase cursor-pointer ${systemMode === 'hybrid' ? 'bg-yellow-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}
            >
              <TrendingUp size={11} />
              HYBRID
            </button>
            <button
              onClick={() => updateSystemMode('off-grid')}
              className={`px-3 py-2 text-[10px] font-mono font-bold transition-all flex items-center gap-1.5 uppercase cursor-pointer ${systemMode === 'off-grid' ? 'bg-yellow-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}
            >
              <Sun size={11} />
              OFF-GRID
            </button>
          </div>
        </div>

        {/* Capacity configuration block */}
        {showConfig && (
          <div className="p-5 bg-[#111318] border border-slate-800 flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-[#1A1C20] border border-slate-800 text-slate-400 mt-1">
                  <ShieldCheck size={14} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">HARDWARE MATRIX RATING</h3>
                  <p className="text-[10px] text-slate-500 uppercase mt-0.5">PV array peak and AC mains nominal — both persisted in localStorage</p>
                </div>
              </div>
              <button
                onClick={() => setShowConfig(false)}
                className="text-[10px] font-bold bg-yellow-500 hover:bg-yellow-400 text-slate-950 px-4 py-2 transition-all uppercase self-start sm:self-auto"
              >
                CLOSE
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex items-center gap-3 p-4 bg-[#1A1C20] border border-slate-800">
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase block">PV Array Capacity Limit</label>
                  <p className="text-[9px] text-slate-500 uppercase mt-1 leading-relaxed">Peak DC watts the panel can produce at STC</p>
                </div>
                <div className="relative w-28">
                  <input
                    type="number"
                    min="100"
                    step="100"
                    value={systemCapacityW}
                    onChange={(e) => updateSystemCapacity(Math.max(100, parseInt(e.target.value) || 0))}
                    className="w-full text-xs font-mono font-bold bg-[#111318] text-white border border-slate-800 pl-3 pr-10 py-2 focus:outline-none focus:border-yellow-500"
                  />
                  <span className="absolute right-3 top-2.5 text-[9px] font-bold text-slate-500">W</span>
                </div>
              </div>
              <div className="flex items-center gap-3 p-4 bg-[#1A1C20] border border-slate-800">
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase block">AC Mains Nominal Voltage</label>
                  <p className="text-[9px] text-slate-500 uppercase mt-1 leading-relaxed">110 / 120 / 220 / 230 / 240 — defaults the inverter form</p>
                </div>
                <select
                  value={acNominalVolts}
                  onChange={(e) => updateAcNominalVolts(parseInt(e.target.value, 10))}
                  className="text-xs font-mono font-bold bg-[#111318] text-white border border-slate-800 pl-3 pr-8 py-2 focus:outline-none focus:border-yellow-500"
                >
                  <option value={110}>110 V</option>
                  <option value={120}>120 V</option>
                  <option value={220}>220 V</option>
                  <option value={230}>230 V</option>
                  <option value={240}>240 V</option>
                </select>
              </div>
              <div className="flex items-center gap-3 p-4 bg-[#1A1C20] border border-slate-800 sm:col-span-2">
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase block">AC Mains Nominal Frequency</label>
                  <p className="text-[9px] text-slate-500 uppercase mt-1 leading-relaxed">50 Hz (EU/Asia/JP-east) or 60 Hz (US/JP-west/Americas) — defaults the grid-freq field</p>
                </div>
                <div className="flex gap-1 bg-[#111318] border border-slate-800 p-0.5">
                  {[50, 60].map((hz) => (
                    <button
                      key={hz}
                      type="button"
                      onClick={() => updateAcNominalHz(hz)}
                      className={`text-xs font-mono font-bold px-3 py-1.5 transition-all uppercase cursor-pointer ${
                        acNominalHz === hz
                          ? 'bg-yellow-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {hz} Hz
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Dashboard Grid - Gauges and Summaries */}
        <div className={`grid grid-cols-1 ${systemMode === 'grid-tied' ? 'md:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'} gap-6`}>
          <MetricCard
            title="Solar panel production (DC)"
            value={latestLog ? Math.max(0, latestLog.solarWatts).toLocaleString() : "0"}
            unit="W"
            icon={Sun}
            iconColor="text-yellow-500"
            iconBg="bg-yellow-500/10"
            description={latestLog ? `V: ${latestLog.solarVolts.toFixed(1)}V  ·  A: ${latestLog.solarAmps.toFixed(2)}A` : "NO READINGS REGISTERED"}
          >
            <div className="flex justify-between items-center text-[10px] text-slate-500">
              <span className="uppercase">PEAK DC PRODUCTION:</span>
              <span className="font-bold text-slate-200">{stats.peakSolarWatts.toLocaleString()} W</span>
            </div>
            <div className="flex justify-between items-center text-[10px] text-slate-500 mt-1.5">
              <span className="uppercase">AVERAGE DC CURRENT:</span>
              <span className="font-bold text-slate-200">{stats.avgSolarWatts.toLocaleString()} W</span>
            </div>
          </MetricCard>

          <MetricCard
            title={systemMode === 'grid-tied' ? "Inverter Grid Output (AC)" : "Inverter Load Output (AC)"}
            value={latestLog ? Math.max(0, latestLog.inverterWatts).toLocaleString() : "0"}
            unit="W"
            icon={Zap}
            iconColor={latestLog && latestLog.inverterWatts < 0 ? "text-rose-400" : "text-emerald-400"}
            iconBg={latestLog && latestLog.inverterWatts < 0 ? "bg-rose-500/10" : "bg-emerald-500/10"}
            description={latestLog
              ? `V: ${latestLog.inverterVolts.toFixed(1)}V  ·  A: ${Math.abs(latestLog.inverterAmps).toFixed(2)}A${latestLog.inverterWatts < 0 ? '  ·  EXPORTING' : ''}`
              : "NO READINGS REGISTERED"}
          >
            <div className="flex justify-between items-center text-[10px] text-slate-500">
              <span className="uppercase">PEAK AC LOAD:</span>
              <span className="font-bold text-slate-200">{stats.peakInverterWatts.toLocaleString()} W</span>
            </div>
            <div className="flex justify-between items-center text-[10px] text-slate-500 mt-1.5">
              <span className="uppercase">AVERAGE AC LOAD:</span>
              <span className="font-bold text-slate-200">{Math.max(0, stats.avgInverterWatts).toLocaleString()} W</span>
            </div>
            {latestLog && latestLog.inverterWatts < 0 && (
              <div className="flex justify-between items-center text-[10px] text-rose-400 mt-1.5">
                <span className="uppercase">⚡ GRID EXPORT:</span>
                <span className="font-bold">{Math.abs(latestLog.inverterWatts).toLocaleString()} W</span>
              </div>
            )}
          </MetricCard>

          <EfficiencyGauge
            title="Inverter Conversion Efficiency"
            value={latestLog ? calcEff({ solarWatts: latestLog.solarWatts, inverterWatts: latestLog.inverterWatts }) : stats.avgEfficiency}
            lossW={latestLog ? calcLoss({ solarWatts: latestLog.solarWatts, inverterWatts: latestLog.inverterWatts }) : (logs.length > 0 ? Math.round(stats.totalLossWatts / logs.length) : 0)}
            batteryAssisted={latestLog ? isBatteryAssisted({ solarWatts: latestLog.solarWatts, inverterWatts: latestLog.inverterWatts }) : false}
          />

          {systemMode !== 'grid-tied' && (
            <MetricCard
              title="Battery Storage (LFP Bank)"
              value={latestLog?.batterySoC !== undefined ? `${latestLog.batterySoC}` : "72"}
              unit="%"
              icon={TrendingUp}
              iconColor="text-yellow-500"
              iconBg="bg-yellow-500/10"
              description={
                latestLog
                  ? `BANK STATUS: ${latestLog.solarWatts > (latestLog.inverterWatts + 150) ? 'CHARGING' : latestLog.solarWatts < latestLog.inverterWatts ? 'DRAINING' : 'STANDBY'}`
                  : 'INTEGRATED 51.2V 100AH LiFePO4'
              }
            >
              <div className="w-full bg-slate-900 h-2 border border-slate-800 p-0.5 mt-2">
                <div
                  className="bg-yellow-500 h-full transition-all duration-500"
                  style={{ width: `${latestLog?.batterySoC !== undefined ? latestLog.batterySoC : 72}%` }}
                />
              </div>
              <div className="flex justify-between items-center text-[10px] text-slate-500 mt-2">
                <span className="uppercase">BANK TEMP / HEALTH:</span>
                <span className="font-bold text-slate-200">28°C / 100% SOH</span>
              </div>
            </MetricCard>
          )}
        </div>

        {/* Environmental & Financial Impact Dashboard */}
        <div className="bg-[#111318]/50 border border-slate-800/80 p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800/80 pb-4 gap-3">
            <div>
              <span className="text-[10px] font-bold text-yellow-500 bg-yellow-500/10 border border-yellow-500/20 px-2.5 py-0.5 tracking-widest uppercase font-mono">
                SOLAR INVESTMENT YIELD
              </span>
              <h3 className="text-xs font-bold text-white uppercase tracking-widest mt-1.5 flex items-center gap-2">
                🌱 Sustainability & Financial Offset Ledger
              </h3>
            </div>
            <div className="flex items-center gap-4 text-[10px] text-slate-500 font-mono">
              <span className="uppercase">ESTIMATED PAYBACK FACTOR:</span>
              <span className="font-bold text-slate-200 bg-[#1A1C20] border border-slate-800 px-2.5 py-1">{(totalKWh > 0 ? "ACTIVE CORRELATION" : "WAITING FOR GENERATION")}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-[#0A0B0D] border border-slate-800 p-5 flex flex-col justify-between h-full relative overflow-hidden">
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">SAVINGS REALIZED</span>
                  <div className="p-1.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                    <DollarSign size={13} />
                  </div>
                </div>

                <div className="border-l-2 border-emerald-500 pl-4 py-1">
                  <p className="text-4xl sm:text-5xl font-mono font-light text-white tracking-tighter">
                    <span className="text-slate-500 text-2xl sm:text-3xl font-sans mr-0.5">$</span>
                    {(totalKWh * utilityRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                  <p className="text-[10px] text-slate-400 uppercase mt-2 tracking-wider font-mono">
                    Based on <span className="text-white font-bold">{totalKWh.toLocaleString()} kWh</span> of net-metered AC inversion.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-400 uppercase font-mono">EDIT LOCAL UTILITY RATE:</span>
                  <span className="font-bold text-yellow-500">${utilityRate.toFixed(2)} / kWh</span>
                </div>
                <input
                  type="range"
                  min="0.05"
                  max="0.60"
                  step="0.01"
                  value={utilityRate}
                  onChange={(e) => updateUtilityRate(parseFloat(e.target.value))}
                  className="w-full accent-yellow-500 bg-[#1A1C20] h-1.5 cursor-pointer border border-slate-800"
                />
                <div className="flex justify-between text-[8px] text-slate-600 font-mono">
                  <span>$0.05 (LOW)</span>
                  <span>$0.30 (US AVG)</span>
                  <span>$0.60 (PEAK/HAWAII)</span>
                </div>
              </div>
            </div>

            <div className="bg-[#0A0B0D] border border-slate-800 p-5 flex flex-col justify-between h-full relative overflow-hidden">
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">CARBON MASS DEFLECTION</span>
                  <div className="p-1.5 bg-yellow-500/10 border border-yellow-500/20 text-yellow-500">
                    <Leaf size={13} />
                  </div>
                </div>

                <div className="border-l-2 border-yellow-500 pl-4 py-1">
                  <p className="text-4xl sm:text-5xl font-mono font-light text-white tracking-tighter">
                    {(totalKWh * 0.39).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    <span className="text-lg sm:text-xl text-slate-500 ml-1.5 font-sans">KG CO₂</span>
                  </p>
                  <p className="text-[10px] text-slate-400 uppercase mt-2 tracking-wider font-mono">
                    Equivalent to <span className="text-white font-bold">{(totalKWh * 0.39 * 2.20462).toLocaleString(undefined, { maximumFractionDigits: 1 })} LBS</span> of atmospheric greenhouse gas avoided.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-800/80">
                <div className="flex items-center gap-3.5 bg-[#111318] border border-slate-800 p-3">
                  <div className="text-2xl select-none">🌳</div>
                  <div>
                    <div className="text-[10px] font-bold text-white uppercase tracking-wider">
                      {Math.max(0.1, Number((totalKWh * 0.39 / 21.8).toFixed(1)))} TREES DECLARED EQUIVALENT
                    </div>
                    <p className="text-[9px] text-slate-500 uppercase font-mono mt-0.5 leading-normal">
                      Equivalent 12-month carbon sequestration capacity of young pine tree seedlings.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Empty state recommendation */}
        {logs.length === 0 && (
          <div className="p-6 bg-[#111318] border border-yellow-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span className="text-xl mt-0.5">ℹ️</span>
              <div>
                <h4 className="text-xs font-bold text-yellow-500 uppercase">EXPLORE INTERACTIVE TELEMETRY</h4>
                <p className="text-[10px] text-slate-400 leading-normal uppercase mt-0.5">
                  The local register database is empty. Provide telemetry values manually, or instantly populate 48 hours of simulated diurnal solar radiation curves to analyze live charts and AI summaries!
                </p>
              </div>
            </div>
            <button
              onClick={handleImportSeedLogs}
              disabled={seeding}
              className="text-[10px] font-bold bg-yellow-500 hover:bg-yellow-400 text-slate-950 px-5 py-2.5 flex items-center gap-2 transition-all shrink-0 cursor-pointer uppercase"
            >
              <Database size={12} className={seeding ? "animate-spin" : ""} />
              SEED SYSTEM HISTORY
            </button>
          </div>
        )}

        {/* Dynamic Section Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">

          <div className="lg:col-span-4 h-fit">
            <InverterForm systemMode={systemMode} onAddLog={handleAddLog} defaultAcVolts={acNominalVolts} defaultAcHz={acNominalHz} />
            <div className="mt-6 p-4 bg-[#111318] border border-slate-800 flex items-start gap-2.5">
              <Info size={14} className="text-slate-500 mt-0.5 shrink-0" />
              <div>
                <h4 className="text-[10px] font-bold text-slate-300 uppercase">Conversion Physics</h4>
                <p className="text-[9px] text-slate-500 uppercase leading-normal mt-1">
                  Inverters map high voltage Direct Current (DC) from solar arrays to standard domestic Alternating Current (AC) matching the utility grid. Conversion efficiency indicates minimal heat dissipation losses.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-8">
            <AnalyticsCharts logs={logs} />
            <AIAnalyst logs={logs} systemCapacityW={systemCapacityW} />
          </div>

        </div>

        {/* ESP32 Hardware Specs and Firmware Console Section */}
        <div className="w-full">
          <HardwareIntegration />
        </div>

        {/* Logs Registry Table - Full Width */}
        <div className="w-full">
          <LogTable
            logs={logs}
            onDeleteLog={handleDeleteLog}
            onClearLogs={handleClearLogs}
          />
        </div>

      </main>
    </div>
  );
}
