import { useState, useEffect, useMemo, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { LogEntry, InverterStats } from './types';
import { aggregateStats, energyBreakdown, isMainsBypass, totalKWh as computeTotalKWh } from './lib/metrics';
import { MetricCard, EfficiencyGauge } from './components/MetricCard';
import { TelemetryBreakdown } from './components/TelemetryBreakdown';
import { InverterForm } from './components/InverterForm';
import { LogTable } from './components/LogTable';
import { AnalyticsCharts } from './components/AnalyticsCharts';
import { AIAnalyst } from './components/AIAnalyst';
import { HardwareIntegration } from './components/HardwareIntegration';
import { DesktopInstallModal } from './components/DesktopInstallModal';
import { ConnectionMethodsModal } from './components/ConnectionMethodsModal';
import { UsbInverterModal } from './components/UsbInverterModal';
import { SettingsModal } from './components/SettingsModal';
import { SystemEventsLog } from './components/SystemEventsLog';
import { FirstRunWizard } from './components/FirstRunWizard';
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
  DollarSign, 
  Leaf, 
  FileText, 
  User, 
  LogIn, 
  LogOut, 
  Lock, 
  AlertTriangle, 
  Monitor, 
  Radio,
  Usb
} from 'lucide-react';

// Firebase core modules and references
import { 
  onAuthStateChanged, 
  signInWithPopup, 
  signInAnonymously, 
  signOut, 
  User as FirebaseUser 
} from 'firebase/auth';
import { doc, getDoc, setDoc, collection, deleteDoc, getDocs, writeBatch, query, orderBy } from 'firebase/firestore';
import { auth, db, googleProvider } from './lib/firebase';
import { apiFetch } from './lib/api';
import { detectMode, StorageMode } from './lib/storage';

export default function App() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [systemCapacityW, setSystemCapacityW] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('sunny_system_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.maxSolarArrayWatts === 'number' && parsed.maxSolarArrayWatts > 0) {
          return parsed.maxSolarArrayWatts;
        }
      }
    } catch {}
    return 4000;
  });
  const [visuals, setVisuals] = useState<{
    uiScale: 'normal' | 'large' | 'xlarge';
    pageWidth: 'standard' | 'wide' | 'full';
    highContrast: boolean;
  }>(() => {
    try {
      const saved = localStorage.getItem('sunny_system_settings');
      if (saved) {
        const p = JSON.parse(saved);
        return {
          uiScale: p.uiScale === 'large' || p.uiScale === 'xlarge' ? p.uiScale : 'normal',
          pageWidth: p.pageWidth === 'wide' || p.pageWidth === 'full' ? p.pageWidth : 'standard',
          highContrast: Boolean(p.highContrast),
        };
      }
    } catch {}
    return { uiScale: 'normal', pageWidth: 'standard', highContrast: false };
  });

  useEffect(() => {
    const px = visuals.uiScale === 'xlarge' ? '21px' : visuals.uiScale === 'large' ? '18.5px' : '16px';
    document.documentElement.style.fontSize = px;
    if (visuals.highContrast) {
      document.documentElement.dataset.highContrast = 'true';
    } else {
      delete document.documentElement.dataset.highContrast;
    }
  }, [visuals]);

  const containerWidthClass =
    visuals.pageWidth === 'full'
      ? 'max-w-full'
      : visuals.pageWidth === 'wide'
      ? 'max-w-[1600px]'
      : 'max-w-7xl';

  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [linkStatus, setLinkStatus] = useState<any>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<{ type: 'info' | 'error'; message: string } | null>(null);
  const [requiresToken, setRequiresToken] = useState<boolean>(false);
  const [apiTokenInput, setApiTokenInput] = useState<string>(() => localStorage.getItem('sunny_api_token') || '');
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [showConnectionMethodsModal, setShowConnectionMethodsModal] = useState<boolean>(false);
  const [showUsbModal, setShowUsbModal] = useState<boolean>(false);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [showFirstRunWizard, setShowFirstRunWizard] = useState<boolean>(false);

  // Check if this is a fresh customer first-run (no onboardingCompleted flag yet)
  useEffect(() => {
    if (localStorage.getItem('sunny_onboarding_done') === '1') return;
    apiFetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && !data.onboardingCompleted) {
          setShowFirstRunWizard(true);
        }
      })
      .catch(() => {});
  }, []);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'connection' | 'system' | 'inverter' | 'battery'>('connection');
  const [activePage, setActivePage] = useState<'dashboard' | 'events' | 'manual' | 'hardware'>('dashboard');
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const [storageMode, setStorageMode] = useState<StorageMode>(() => {
    const saved = localStorage.getItem('solar_logger_storage_mode');
    return (saved as StorageMode) || 'firebase';
  });
  
  // Firebase Auth states
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  
  const [systemMode, setSystemMode] = useState<'grid-tied' | 'hybrid' | 'off-grid'>(() => {
    const saved = localStorage.getItem('solar_logger_system_mode');
    return (saved as any) || 'hybrid';
  });

  const [simulatedBatterySoC, setSimulatedBatterySoC] = useState<number>(72);
  const simulatedBatterySoCRef = useRef<number>(72);
  const [utilityRate, setUtilityRate] = useState<number>(() => {
    const saved = localStorage.getItem('solar_logger_utility_rate');
    return saved ? parseFloat(saved) : 0.16;
  });

  const readLocalLogs = (): LogEntry[] => {
    try {
      const saved = localStorage.getItem('solar_logger_logs');
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const writeLocalLogs = (entries: LogEntry[]) => {
    try {
      const capped = entries.length > 500 ? entries.slice(-500) : entries;
      localStorage.setItem('solar_logger_logs', JSON.stringify(capped));
    } catch {
      // Ignore QuotaExceededError gracefully
    }
  };

  // The server returns logs newest-first, but the UI reads logs[logs.length - 1]
  // as the current reading - keep the array oldest-first so the live values
  // actually show up.
  const sortLogsAscending = (entries: LogEntry[]): LogEntry[] =>
    [...entries].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Storage Mode Bootstrap & Auth initialization
  useEffect(() => {
    let isMounted = true;
    let unsubscribeAuth: (() => void) | undefined;

    async function loadLocalLogs() {
      try {
        const res = await apiFetch('/api/logs');
        if (res.status === 401) {
          if (isMounted) {
            setRequiresToken(true);
            setShowConfig(true);
            setUiNotice({
              type: 'error',
              message: 'API_TOKEN is enabled on the server. Enter your Bearer token in Configuration to load local logs.'
            });
          }
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (isMounted && Array.isArray(data.logs)) {
            setLogs(sortLogsAscending(data.logs));
          }
        }
      } catch (e) {
        console.warn("Could not load from /api/logs, falling back to localStorage", e);
        if (isMounted) {
          setLogs(readLocalLogs());
        }
      }
    }

    async function initApp() {
      try {
        const detected = await detectMode('');
        if (!isMounted) return;

        setRequiresToken(detected.requiresToken);

        // If local mode is active on the server or forced locally
        const activeMode: StorageMode = detected.mode === 'local' 
          ? 'local' 
          : (localStorage.getItem('solar_logger_storage_mode') as StorageMode) || detected.mode;
        
        setStorageMode(activeMode);

        if (activeMode === 'local') {
          await loadLocalLogs();
          // Self-hosted mode: the USB bridge feeds /api/logs, so start the live
          // poll straight away instead of making the operator press a button.
          if (isMounted) setAutoRefresh(true);
          if (isMounted) setAuthLoading(false);
          return;
        }

        // Firebase Mode: Listen for Auth changes and load configuration & logs
        unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
          if (!isMounted) return;
          setAuthLoading(true);

          if (firebaseUser) {
            setCurrentUser(firebaseUser);
            
            // Load user settings from Firestore
            const userDocRef = doc(db, 'users', firebaseUser.uid);
            try {
              const userDocSnap = await getDoc(userDocRef);
              
              if (userDocSnap.exists()) {
                const userData = userDocSnap.data();
                if (isMounted) {
                  if (userData.systemMode) setSystemMode(userData.systemMode);
                  if (userData.utilityRate !== undefined) setUtilityRate(userData.utilityRate);
                  if (userData.systemCapacityW !== undefined) setSystemCapacityW(userData.systemCapacityW);
                }
              } else {
                // Seed profile
                await setDoc(userDocRef, {
                  uid: firebaseUser.uid,
                  email: firebaseUser.email || 'guest@sunnyside.local',
                  displayName: firebaseUser.displayName || 'Solar Analyst',
                  photoURL: firebaseUser.photoURL || '',
                  systemMode,
                  utilityRate,
                  systemCapacityW,
                  updatedAt: new Date().toISOString()
                });
              }

              // Query user telemetry logs from Firestore
              const logsQuery = query(
                collection(db, 'users', firebaseUser.uid, 'logs'),
                orderBy('timestamp', 'asc')
              );
              
              const logsSnap = await getDocs(logsQuery);
              const fbLogs: LogEntry[] = [];
              logsSnap.forEach((d) => {
                fbLogs.push({
                  ...(d.data() as Omit<LogEntry, 'id'>),
                  id: d.id
                });
              });

              // Perform automatic migration if Firestore has no logs but local storage has them
              const localLogs = readLocalLogs();
              if (fbLogs.length === 0 && localLogs.length > 0) {
                try {
                  const batch = writeBatch(db);
                  localLogs.forEach((log) => {
                    const logDocRef = doc(db, 'users', firebaseUser.uid, 'logs', log.id);
                    const { id, ...logData } = log;
                    const cleanedLogData: Record<string, any> = {};
                    Object.entries(logData).forEach(([k, v]) => {
                      if (v !== undefined) cleanedLogData[k] = v;
                    });
                    batch.set(logDocRef, {
                      ...cleanedLogData,
                      userId: firebaseUser.uid
                    });
                  });
                  await batch.commit();

                  const reloadedSnap = await getDocs(logsQuery);
                  const reloadedLogs: LogEntry[] = [];
                  reloadedSnap.forEach((d) => {
                    reloadedLogs.push({
                      ...(d.data() as Omit<LogEntry, 'id'>),
                      id: d.id
                    });
                  });
                  if (isMounted) setLogs(reloadedLogs);
                } catch (e) {
                  console.error("Migration notice: ", e);
                  if (isMounted) setLogs([]);
                }
              } else if (isMounted) {
                setLogs(fbLogs);
              }
            } catch (err: any) {
              console.warn("Firestore access error:", err);
              // Graceful fallback to cached logs without crashing
              if (isMounted) {
                setLogs(readLocalLogs());
              }
              if (err?.code === 'permission-denied' && isMounted) {
                setAuthError(
                  `Firestore denied access for users/${firebaseUser.uid}. Using local browser cache, or switch to LOCAL mode for self-hosted SQLite storage.`
                );
              }
            }
          } else {
            setCurrentUser(null);
            if (isMounted) {
              setLogs(readLocalLogs());
            }
          }
          if (isMounted) setAuthLoading(false);
        });
      } catch (err) {
        console.warn("Initialization error:", err);
        if (isMounted) setAuthLoading(false);
      }
    }

    initApp();
    return () => {
      isMounted = false;
      if (unsubscribeAuth) unsubscribeAuth();
    };
  }, []);

  // Save settings on changes
  const updateSystemMode = async (mode: 'grid-tied' | 'hybrid' | 'off-grid') => {
    setSystemMode(mode);
    localStorage.setItem('solar_logger_system_mode', mode);
    if (storageMode !== 'local' && auth.currentUser) {
      try {
        await setDoc(doc(db, 'users', auth.currentUser.uid), {
          systemMode: mode,
          utilityRate,
          systemCapacityW,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.error("Failed to update system mode in Firestore", err);
        setAuthError("Could not sync system mode to Firestore; saved locally.");
      }
    }
  };

  const updateUtilityRate = async (rate: number) => {
    setUtilityRate(rate);
    localStorage.setItem('solar_logger_utility_rate', rate.toString());
    if (storageMode !== 'local' && auth.currentUser) {
      try {
        await setDoc(doc(db, 'users', auth.currentUser.uid), {
          systemMode,
          utilityRate: rate,
          systemCapacityW,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.error("Failed to update utility rate in Firestore", err);
      }
    }
  };

  const updateSystemCapacity = async (capacity: number) => {
    setSystemCapacityW(capacity);
    if (storageMode !== 'local' && auth.currentUser) {
      try {
        await setDoc(doc(db, 'users', auth.currentUser.uid), {
          systemMode,
          utilityRate,
          systemCapacityW: capacity,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.error("Failed to update array capacity in Firestore", err);
      }
    }
  };

  // Sync simulated battery SoC with latest logs on load
  useEffect(() => {
    simulatedBatterySoCRef.current = simulatedBatterySoC;
  }, [simulatedBatterySoC]);

  useEffect(() => {
    if (logs.length > 0) {
      const lastWithBatt = [...logs].reverse().find(l => l.batterySoC !== undefined);
      if (lastWithBatt && lastWithBatt.batterySoC !== undefined) {
        setSimulatedBatterySoC(lastWithBatt.batterySoC);
        simulatedBatterySoCRef.current = lastWithBatt.batterySoC;
      }
    }
  }, [logs]);

  // Live telemetry feed.
  //   local    -> poll /api/logs for the REAL rows the USB bridge posts
  //   firebase -> simulated demo stream (there is no local bridge in that mode)
  // The old code always simulated, which meant the AUTO REFRESH button wrote
  // fabricated readings into the same SQLite table the bridge uses.
  useEffect(() => {
    if (!autoRefresh) return;

    if (storageMode === 'local') {
      const poll = async () => {
        try {
          const [logsRes, linkRes] = await Promise.all([
            apiFetch('/api/logs?limit=500'),
            apiFetch('/api/bridge/status'),
          ]);
          if (logsRes.ok) {
            const data = await logsRes.json();
            if (Array.isArray(data.logs)) {
              setLogs((prev) => {
                const byId = new Map<string, LogEntry>();
                for (const item of prev) {
                  if (item?.id) byId.set(item.id, item);
                }
                for (const item of data.logs) {
                  if (item?.id) byId.set(item.id, item);
                }
                const merged = sortLogsAscending(Array.from(byId.values()));
                writeLocalLogs(merged.slice(-500));
                return merged;
              });
            }
          }
          if (linkRes.ok) {
            const linkData = await linkRes.json();
            setLinkStatus(linkData.status || null);
          }
        } catch (e) {
          console.warn('Live poll failed - keeping the last known readings', e);
        }
      };
      poll();
      const pollInterval = setInterval(poll, 5000);
      return () => clearInterval(pollInterval);
    }

    const interval = setInterval(() => {
      const now = new Date();
      const hour = now.getHours();
      
      // Solar curve calculation
      const hourOffset = hour - 13; // Peak at 13:00 (1 PM)
      const solarFactor = Math.max(0, Math.exp(-Math.pow(hourOffset, 2) / 14));
      
      // Calculate realistic metrics
      const voltageFluc = (Math.sin(hour / 2) * 15) + (Math.random() * 5);
      const solarVolts = solarFactor > 0 ? Math.round(320 + voltageFluc) : 0;
      
      const maxAmps = 10.5;
      const baseAmps = maxAmps * solarFactor;
      const ampsFluc = (Math.random() * 0.4) - 0.2;
      const solarAmps = solarFactor > 0 ? Math.max(0.1, Math.round((baseAmps + ampsFluc) * 100) / 100) : 0;
      
      const solarWatts = Math.round(solarVolts * solarAmps);
      const baseEff = 96.2;
      const tempFactor = hour >= 11 && hour <= 15 ? 1.5 : 0.5;
      const efficiency = solarFactor > 0 
        ? Number((baseEff - tempFactor - (Math.random() * 0.8)).toFixed(1))
        : 0;
        
      let inverterWatts = Math.round(solarWatts * (efficiency / 100));
      
      // Mode-specific modifications
      let battSoC: number | undefined = undefined;
      let gridFreq: number | undefined = Number((59.95 + (Math.random() * 0.1)).toFixed(2));
      let modeNotes = "";

      if (systemMode !== 'grid-tied') {
        let change = 0;
        if (solarWatts > 1200) {
          change = 0.8 + (Math.random() * 0.4);
        } else if (solarWatts < 400) {
          change = -0.5 - (Math.random() * 0.3);
        } else {
          change = 0.1 - (Math.random() * 0.1);
        }
        const nextVal = Number(Math.min(100, Math.max(0, simulatedBatterySoCRef.current + change)).toFixed(1));
        simulatedBatterySoCRef.current = nextVal;
        setSimulatedBatterySoC(nextVal);
        battSoC = Math.round(nextVal);
      }

      if (systemMode === 'off-grid') {
        gridFreq = undefined; // No utility grid synchronization
        if (battSoC !== undefined && battSoC <= 10) {
          // Force inverter standby if battery too low
          inverterWatts = 0;
          modeNotes = `Off-grid telemetry. CRITICAL LOW BATTERY (${battSoC}%). Inverter load disconnected to preserve battery bank.`;
        } else {
          // Off-grid load is limited by solar + battery inverter output capability (max 3000W)
          inverterWatts = Math.min(3000, Math.round(inverterWatts + (solarWatts > 1000 ? 200 : -100)));
          modeNotes = `Off-grid telemetry stream. Isolated standalone inverter mode. Battery SoC: ${battSoC}%.`;
        }
      } else if (systemMode === 'hybrid') {
        if (battSoC !== undefined && battSoC <= 20) {
          // Supplemental utility bypass active
          modeNotes = `Hybrid telemetry stream. Low Battery (${battSoC}%), drawing supplemental bypass current from grid to cover home load.`;
        } else {
          modeNotes = `Hybrid telemetry stream. Smart storage and net-metered load balancing active. Battery SoC: ${battSoC}%.`;
        }
      } else {
        // grid-tied
        modeNotes = `Grid-tied telemetry stream. Active net-metered feedback to public utility grid. Dynamic phase synchronization locked.`;
      }

      const inverterVolts = Math.round(240 + (Math.sin(hour / 4) * 3) + (Math.random() * 1.5));
      const inverterAmps = inverterWatts > 0 ? Math.max(0.1, Math.round((inverterWatts / inverterVolts) * 100) / 100) : 0;
      
      const ambientTemp = 18 + Math.sin((hour - 8) / 3) * 8;
      const panelTemp = Math.round(ambientTemp + (solarFactor * 25));
      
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
        batterySoC: battSoC,
        systemMode,
        weather: solarFactor > 0.6 ? 'sunny' : (solarFactor > 0.2 ? 'cloudy' : 'overcast'),
        notes: modeNotes
      };
      
      if (auth.currentUser) {
        const { id, ...logData } = newLiveLog;
        const cleanedLogData: Record<string, any> = {};
        Object.entries(logData).forEach(([key, val]) => {
          if (val !== undefined) {
            cleanedLogData[key] = val;
          }
        });
        setDoc(doc(db, 'users', auth.currentUser.uid, 'logs', newLiveLog.id), {
          ...cleanedLogData,
          userId: auth.currentUser.uid
        }).catch(err => {
          console.error("Error saving live log to Firestore:", err);
          setAuthError("Failed to sync live reading to Firestore (saved in local browser cache).");
        });
      }

      setLogs((prev) => {
        const updated = [...prev, newLiveLog].sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );
        writeLocalLogs(updated);
        return updated;
      });
    }, 5000); // 5 seconds polling rate

    return () => clearInterval(interval);
  }, [autoRefresh, systemMode, storageMode]);

  // Save logs to local storage whenever they change (serves as a robust offline fallback)
  const saveLogs = async (updatedLogs: LogEntry[]) => {
    setLogs(updatedLogs);
    writeLocalLogs(updatedLogs);
  };

  // Add a new log entry
  const handleAddLog = async (newEntry: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string }) => {
    const logId = `log-${Date.now()}`;
    const log: LogEntry = {
      ...newEntry,
      id: logId,
      timestamp: newEntry.timestamp || new Date().toISOString()
    };
    
    // Insert and sort chronologically
    const updated = [...logs, log].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    await saveLogs(updated);

    if (storageMode === 'local') {
      try {
        await apiFetch('/api/logs', {
          method: 'POST',
          body: JSON.stringify({ logs: [log] })
        });
      } catch (err) {
        console.warn("Local storage logging notice:", err);
      }
    } else if (auth.currentUser) {
      try {
        const { id, ...logData } = log;
        const cleanedLogData: Record<string, any> = {};
        Object.entries(logData).forEach(([key, val]) => {
          if (val !== undefined) {
            cleanedLogData[key] = val;
          }
        });
        await setDoc(doc(db, 'users', auth.currentUser.uid, 'logs', logId), {
          ...cleanedLogData,
          userId: auth.currentUser.uid
        });
      } catch (err) {
        console.error("Failed to add log to Firestore:", err);
        setAuthError("Failed to write telemetry log to Firestore (saved locally).");
      }
    }
  };

  // Delete a log entry
  const handleDeleteLog = async (id: string) => {
    const filtered = logs.filter(log => log.id !== id);
    await saveLogs(filtered);

    if (storageMode === 'local') {
      try {
        await apiFetch(`/api/logs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (err) {
        console.warn("Local storage delete notice:", err);
      }
    } else if (auth.currentUser) {
      try {
        await deleteDoc(doc(db, 'users', auth.currentUser.uid, 'logs', id));
      } catch (err) {
        console.error("Failed to delete log from Firestore:", err);
        setAuthError("Failed to delete record from Firestore.");
      }
    }
  };

  // Clear all logs
  const handleClearLogs = async () => {
    await saveLogs([]);

    if (storageMode === 'local') {
      try {
        await apiFetch('/api/logs', { method: 'DELETE' });
      } catch (err) {
        console.warn("Local storage clear notice:", err);
      }
    } else if (auth.currentUser) {
      try {
        const logsSnap = await getDocs(collection(db, 'users', auth.currentUser.uid, 'logs'));
        const batch = writeBatch(db);
        logsSnap.forEach((d) => {
          batch.delete(doc(db, 'users', auth.currentUser.uid, 'logs', d.id));
        });
        await batch.commit();
      } catch (err) {
        console.error("Failed to clear logs from Firestore:", err);
        setAuthError("Failed to clear Firestore telemetry registry.");
      }
    }
  };

  // Seed 48 hours of historical readings from our backend API
  const handleImportSeedLogs = async () => {
    setSeeding(true);
    setUiNotice(null);
    try {
      const res = await apiFetch("/api/seed-logs");
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload.error || `Server returned HTTP ${res.status} generating seed logs.`);
      }
      const data = await res.json();
      const seededLogs = data.logs as LogEntry[];
      await saveLogs(seededLogs);

      if (storageMode === 'local') {
        try {
          await apiFetch('/api/logs', {
            method: 'POST',
            body: JSON.stringify({ logs: seededLogs })
          });
        } catch (err) {
          console.warn("Local storage seed notice:", err);
        }
      } else if (auth.currentUser) {
        console.log("Seeding telemetry logs to Firestore for user:", auth.currentUser.uid);
        const batch = writeBatch(db);
        seededLogs.forEach((log) => {
          const logDocRef = doc(db, 'users', auth.currentUser!.uid, 'logs', log.id);
          const { id, ...logData } = log;
          const cleanedLogData: Record<string, any> = {};
          Object.entries(logData).forEach(([key, val]) => {
            if (val !== undefined) {
              cleanedLogData[key] = val;
            }
          });
          batch.set(logDocRef, {
            ...cleanedLogData,
            userId: auth.currentUser!.uid
          });
        });
        try {
          await batch.commit();
        } catch (err) {
          console.error("Seed batch commit failed:", err);
          setAuthError("Seeded locally, but Firestore batch write was denied. Check authentication.");
        }
      }
      setUiNotice({ type: 'info', message: `Loaded ${seededLogs.length} 48-hour solar telemetry records.` });
    } catch (e: any) {
      console.error(e);
      setUiNotice({ type: 'error', message: e?.message || "Failed to seed historical data. Please verify your server connection." });
    } finally {
      setSeeding(false);
    }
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

    // Brand color constants
    const primaryColor = [17, 19, 24]; // Dark slate background header
    const accentColor = [234, 179, 8];  // yellow-500
    const textDark = [30, 41, 59];      // slate-800
    const textMuted = [100, 116, 139];   // slate-500

    // Draw header box
    doc.setFillColor(17, 19, 24);
    doc.rect(0, 0, pageWidth, 42, 'F');

    // Draw accent line
    doc.setFillColor(234, 179, 8);
    doc.rect(0, 42, pageWidth, 2.5, 'F');

    // Header Content
    doc.setFont("Helvetica", "bold");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(22);
    doc.text("SUNNY SIDE UP", 14, 18);

    doc.setFont("Helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(150, 150, 150);
    doc.text("PHOTOVOLTAIC ARRAY & GRID INVERTER TELEMETRY INDEX", 14, 25);

    // Metadata on the right
    doc.setFont("Helvetica", "bold");
    doc.setTextColor(234, 179, 8);
    doc.setFontSize(10);
    doc.text("V2.3.0 PRO", pageWidth - 14, 18, { align: "right" });

    doc.setFont("Helvetica", "normal");
    doc.setTextColor(150, 150, 150);
    doc.setFontSize(8);
    doc.text(`REPORT GENERATED: ${new Date().toLocaleString()}`, pageWidth - 14, 25, { align: "right" });
    doc.text(`SYSTEM TOPOLOGY: ${systemMode.toUpperCase()}`, pageWidth - 14, 31, { align: "right" });

    // 1. Executive Summary Section
    let y = 56;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("1. SYSTEM OVERVIEW & PERFORMANCE SUMMARY", 14, y);

    // Section underline
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    // Overview Box
    doc.setFillColor(248, 250, 252); // soft grey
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

    // 2. Financial & Environmental Impact
    y += 33;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("2. SUSTAINABILITY & FINANCIAL YIELD LEDGER", 14, y);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    // Two columns for savings and carbon offset
    const boxWidth = (pageWidth - 34) / 2;

    // Column 1: Financial Savings Realized
    doc.setFillColor(248, 250, 252);
    doc.rect(14, y, boxWidth, 38, 'F');
    doc.setDrawColor(16, 185, 129); // emerald green
    doc.setLineWidth(1);
    doc.line(14, y, 14, y + 38); // Left colored border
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

    // Column 2: Carbon Mass Deflection
    const col2X = 14 + boxWidth + 6;
    doc.setFillColor(248, 250, 252);
    doc.rect(col2X, y, boxWidth, 38, 'F');
    doc.setDrawColor(234, 179, 8); // yellow-500
    doc.setLineWidth(1);
    doc.line(col2X, y, col2X, y + 38); // Left colored border
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.rect(col2X, y, boxWidth, 38, 'S');

    doc.setFont("Helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(202, 138, 4); // darker yellow
    doc.text("CARBON OFFSET REDUCTION", col2X + 4, y + 6);

    const co2Val = `${(totalKWh * 0.39).toLocaleString(undefined, { maximumFractionDigits: 1 })} kg CO2`;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(17, 19, 24);
    doc.text(co2Val, col2X + 4, y + 18);

    const treesVal = totalKWh > 0 ? Number((totalKWh * 0.39 / 21.8).toFixed(1)) : 0;
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Atmospheric avoidance: ${(totalKWh * 0.39 * 2.20462).toLocaleString(undefined, { maximumFractionDigits: 1 })} lbs`, col2X + 4, y + 26);
    doc.text(`Equivalent Trees Sequestration: ${treesVal} trees`, col2X + 4, y + 31);

    // 3. Technical Performance Metrics Section
    y += 48;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("3. SYSTEM CONVERSION & PEAK METRICS", 14, y);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    // Metrics 3 columns
    const colW = (pageWidth - 34) / 3;

    // Card A: Peak Solar Production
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

    // Card B: Peak Inverter Output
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

    // Card C: Average Efficiency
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
    doc.text(`Cumulative Loss: ${energyStats.lossKWh.toFixed(2)} kWh`, 14 + (colW * 2) + 10, y + 17);

    // 4. Historical Telemetry Log Table (last 10 entries)
    y += 30;
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 19, 24);
    doc.text("4. RECENT RECORDED TELEMETRY LOGS", 14, y);
    doc.line(14, y + 2, pageWidth - 14, y + 2);

    y += 8;
    // Table Header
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
      .slice(0, 15); // Show up to last 15 logs

    tableLogs.forEach((log, index) => {
      // Alternating row colors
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

    // Save PDF file
    doc.save(`sunny_side_up_report_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  // Import logs from JSON upload
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileReader = new FileReader();
    if (e.target.files && e.target.files[0]) {
      fileReader.readAsText(e.target.files[0], "UTF-8");
      fileReader.onload = async (event) => {
        try {
          const parsed = JSON.parse(event.target?.result as string);
          if (Array.isArray(parsed) && parsed.every(item => item.solarWatts !== undefined && item.inverterWatts !== undefined)) {
            const merged = [...logs, ...parsed].filter((item, index, self) => 
              index === self.findIndex((t) => t.id === item.id)
            ).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
            await saveLogs(merged);
            if (storageMode === 'local') {
              await apiFetch('/api/logs', {
                method: 'POST',
                body: JSON.stringify({ logs: parsed })
              }).catch(() => {});
            }
            setUiNotice({ type: 'info', message: `Imported ${parsed.length} telemetry records successfully.` });
          } else {
            setUiNotice({ type: 'error', message: "Invalid log backup format. Missing required conversion metrics." });
          }
        } catch {
          setUiNotice({ type: 'error', message: "Failed to parse file. Ensure it is a valid JSON solar backup." });
        }
      };
    }
  };

  // Calculate time-weighted & energy-weighted stats via shared metrics.ts
  const stats = useMemo<InverterStats>(() => {
    const s = aggregateStats(logs);
    return {
      totalLogs: s.totalLogs,
      avgSolarWatts: s.timeWeightedSolarWatts,
      avgInverterWatts: s.timeWeightedInverterWatts,
      avgEfficiency: s.activeAvgEfficiency,
      peakSolarWatts: s.peakSolarWatts,
      peakInverterWatts: s.peakInverterWatts,
      peakSolarAmps: s.peakSolarAmps,
      peakInverterAmps: s.peakInverterAmps,
      totalLossWatts: s.totalLossWatts,
    };
  }, [logs]);

  // Separate solar/battery inverter AC yield from utility MAINS BYPASS pass-through
  const energyStats = useMemo(() => energyBreakdown(logs, 1), [logs]);

  // Solar/battery-displaced AC kWh (excludes utility MAINS BYPASS so savings & CO₂ are accurate)
  const totalKWh = useMemo(
    () => computeTotalKWh(logs, { maxGapHours: 1, excludeBypass: true }),
    [logs]
  );

  // Current latest reading
  const latestLog = useMemo<LogEntry | null>(() => {
    if (logs.length === 0) return null;
    return logs[logs.length - 1];
  }, [logs]);

  // Is the inverter sitting in mains bypass (passing utility straight to the
  // load) rather than inverting? The reported output watts are then MAIN AC.
  const bypassMode = useMemo(() => {
    const extra: any = (latestLog as any)?.extra;
    return extra?.mainsBypass === true || extra?.mode === 'MAINS BYPASS';
  }, [latestLog]);

  // Inverter link state - taken from the bridge's own report plus the age of
  // the last reading, so a dead link reads as dead instead of looking live.
  const linkAgeSec = useMemo(() => {
    const stamp = linkStatus?.lastReadingAt || latestLog?.timestamp;
    if (!stamp) return null;
    const age = Math.round((Date.now() - new Date(stamp).getTime()) / 1000);
    return age >= 0 ? age : null;
  }, [linkStatus, latestLog]);

  const linkState: 'connected' | 'degraded' | 'down' = useMemo(() => {
    if (!linkStatus && !latestLog) return 'down';
    if (linkStatus?.state === 'connected' && linkAgeSec !== null && linkAgeSec <= 45) {
      return 'connected';
    }
    if (linkStatus?.state === 'degraded' || (linkAgeSec !== null && linkAgeSec <= 120)) {
      return 'degraded';
    }
    return 'down';
  }, [linkStatus, linkAgeSec, latestLog]);

  const linkLabel = linkState === 'connected'
    ? `USB LINK LIVE${linkAgeSec !== null ? ` · ${linkAgeSec}s` : ''}`
    : linkState === 'degraded'
      ? `USB LINK DEGRADED${linkAgeSec !== null ? ` · ${linkAgeSec}s` : ''}`
      : 'USB LINK DOWN';

  const linkTitle = linkStatus
    ? `${linkStatus.port || 'no device'} | ${(linkStatus.protocol || '-').toUpperCase()} | map ${linkStatus.map || '-'}`
      + (linkStatus.lastError ? ` | ${linkStatus.lastError}` : '')
      + (linkStatus.flaps ? ` | ${linkStatus.flaps} link drop(s) in the last minute` : '')
    : 'No link status reported by the bridge yet';

  return (
    <div className="min-h-screen bg-[#0A0B0D] text-slate-100 font-mono antialiased pb-16">
      {/* Top Professional Header */}
      <header className="sticky top-0 z-50 bg-[#111318] border-b border-slate-800/80 px-6 py-4">
        <div className={`${containerWidthClass} mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4`}>
          
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-[#1A1C20] border border-slate-800 text-yellow-500">
              <Sun size={20} className="animate-spin-slow" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-widest text-white uppercase flex items-center gap-2">
                Sunny Side Up <span className="text-[9px] bg-yellow-500/10 border border-yellow-500/20 px-2 py-0.5 text-yellow-500 tracking-widest font-bold">V2.3.0 PRO</span>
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

            <div
              className="font-mono text-white bg-[#1A1C20] border border-slate-700 px-4 py-2 flex flex-col justify-center leading-tight uppercase tracking-wider"
              title="Current local date/time and last telemetry sync timestamp"
            >
              <span className="text-sm sm:text-base font-extrabold tracking-wide text-white">
                {nowClock.toLocaleDateString()} · {nowClock.toLocaleTimeString()}
              </span>
              <span className="text-[10px] font-semibold text-slate-400 mt-0.5">
                LAST SYNC:{' '}
                {latestLog?.timestamp
                  ? `${new Date(latestLog.timestamp).toLocaleDateString()} · ${new Date(latestLog.timestamp).toLocaleTimeString()}`
                  : 'NEVER'}
              </span>
            </div>

            {(() => {
              const latest = latestLog;
              const ageMs = latest?.timestamp ? Date.now() - new Date(latest.timestamp).getTime() : Infinity;
              const isLive = ageMs < 45000;
              const notes = String(latest?.notes || '');
              const id = String(latest?.id || '');
              const connType = id.startsWith('esp32-') || notes.includes('ESP32')
                ? 'WIRELESS (ESP32-S3)'
                : id.startsWith('usb-') || notes.includes('MODBUS')
                ? 'USB DIRECT'
                : latest
                ? 'MANUAL / API'
                : 'NO LINK';
              return (
                <button
                  onClick={() => { setSettingsInitialTab('connection'); setShowSettingsModal(true); }}
                  className={`text-[10px] font-mono font-bold px-3.5 py-2 flex items-center gap-1.5 border transition-all uppercase cursor-pointer ${
                    isLive
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/25'
                      : 'bg-amber-500/10 text-amber-300 border-amber-500/40 hover:bg-amber-500/20'
                  }`}
                  title="Click to configure connection method (ESP32-S3 Wi-Fi, Direct USB, Web Serial, RS485)"
                >
                  <span className={`w-2 h-2 rounded-full ${isLive ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
                  {isLive ? `ONLINE · ${connType}` : `OFFLINE (${connType})`}
                </button>
              );
            })()}

            <button
              onClick={() => { setSettingsInitialTab('system'); setShowSettingsModal(true); }}
              className="text-[10px] font-mono font-bold text-slate-200 bg-[#1A1C20] hover:bg-slate-800 border border-slate-700 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
              title="Configure connection method, battery type, solar array size, date/time, and inverter Modbus settings"
            >
              <Settings size={12} className="text-yellow-400" />
              SETTINGS
            </button>

            <button
              onClick={() => setShowInstallModal(true)}
              className="text-[10px] font-mono font-bold text-slate-300 bg-[#1A1C20] hover:bg-slate-800 border border-slate-700 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
              title="Install as a Standalone Desktop Application with Desktop Icon"
            >
              <Monitor size={12} className="text-slate-400" />
              INSTALL APP
            </button>

            {logs.length === 0 ? (
              <button
                onClick={handleImportSeedLogs}
                disabled={seeding}
                className="text-[10px] font-mono font-bold text-slate-950 bg-yellow-500 hover:bg-yellow-400 border border-yellow-600 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer disabled:opacity-55"
              >
                <Database size={12} className={seeding ? "animate-spin" : ""} />
                {seeding ? "LOADING INDEX..." : "LOAD DEMO DATA (FAKE)"}
              </button>
            ) : (
              <>
                <button
                  onClick={handleDownloadPDFReport}
                  className="text-[10px] font-mono font-bold text-slate-950 bg-yellow-500 hover:bg-yellow-400 border border-yellow-600 px-3.5 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
                  title="Download PDF Telemetry Report"
                >
                  <FileText size={12} />
                  DOWNLOAD REPORT
                </button>
                <button
                  onClick={handleExportJSON}
                  className="text-[10px] font-mono font-bold text-slate-300 bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-3 py-2 flex items-center gap-1.5 transition-all uppercase cursor-pointer"
                  title="Export records to JSON file"
                >
                  <Download size={12} />
                  EXPORT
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
              </>
            )}

            {/* Storage Mode & Auth Controls */}
            <div className="flex items-center gap-2 border-l border-slate-800/80 pl-2 ml-1">
              {storageMode === 'local' ? (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-[#1A1C20] border border-amber-500/40 px-2.5 py-1.5">
                    <Database size={13} className="text-amber-400" />
                    <div className="hidden sm:flex flex-col text-left">
                      <span className="text-[8px] font-bold text-white uppercase tracking-wider">
                        LOCAL SQLITE
                      </span>
                      <span className="text-[7px] text-amber-400 font-bold uppercase tracking-widest mt-[-2px]">
                        ● SELF-HOSTED (sunny.db)
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      localStorage.setItem('solar_logger_storage_mode', 'firebase');
                      setStorageMode('firebase');
                      window.location.reload();
                    }}
                    className="text-[9px] font-mono font-bold text-slate-400 hover:text-white bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-2.5 py-2 transition-all uppercase cursor-pointer"
                    title="Switch to Cloud Sync mode"
                  >
                    CLOUD MODE
                  </button>
                </div>
              ) : authLoading ? (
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
                  <button
                    onClick={() => {
                      localStorage.setItem('solar_logger_storage_mode', 'local');
                      setStorageMode('local');
                      window.location.reload();
                    }}
                    className="text-[9px] font-mono font-bold text-slate-400 hover:text-white bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 px-2 py-2 transition-all uppercase cursor-pointer"
                    title="Switch to Local SQLite storage mode"
                  >
                    LOCAL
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
                  <button
                    onClick={() => {
                      localStorage.setItem('solar_logger_storage_mode', 'local');
                      setStorageMode('local');
                      window.location.reload();
                    }}
                    className="text-[9px] font-mono font-bold text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 px-2 py-2 transition-all uppercase cursor-pointer"
                    title="Switch to Local SQLite mode (offline / self-hosted)"
                  >
                    LOCAL
                  </button>
                </div>
              )}
            </div>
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
                <p className="font-bold uppercase tracking-wider text-[10px]">Database Authentication Constraint</p>
                <p className="mt-1 leading-relaxed text-slate-300">
                  {authError}
                </p>
                <div className="mt-2 text-[9px] text-slate-500 leading-relaxed font-sans max-w-4xl space-y-1">
                  <p><strong>Recommended Next Steps:</strong></p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>
                      <strong>Enable Anonymous Sign-In:</strong> Go to your <a href={`https://console.firebase.google.com/project/${auth.app.options.projectId}/authentication/providers`} target="_blank" rel="noopener noreferrer" className="text-yellow-500 hover:underline font-bold">Firebase Console &rarr; Authentication &rarr; Sign-in method</a> and enable the <strong>Anonymous</strong> provider.
                    </li>
                    <li>
                      <strong>Google Sign-In Popup Support:</strong> Browsers block third-party popups inside iframes. To use Google Account sync, click the <strong>Open in New Tab</strong> button at the top-right corner of the screen and try again.
                    </li>
                  </ul>
                </div>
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

      {/* Inline Operation Notice Banner */}
      {uiNotice && (
        <div className="max-w-7xl mx-auto px-6 mt-4">
          <div className={`p-3.5 text-xs flex items-center justify-between gap-3 border ${
            uiNotice.type === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          }`}>
            <span className="font-mono">{uiNotice.message}</span>
            <button
              onClick={() => setUiNotice(null)}
              className="text-slate-400 hover:text-white uppercase font-bold text-[9px] px-2 py-1 border border-slate-800 bg-[#14161C] cursor-pointer"
            >
              DISMISS
            </button>
          </div>
        </div>
      )}

      {/* Main Container */}
      <main className={`${containerWidthClass} mx-auto px-6 mt-8 space-y-8`}>
        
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

        {/* Capacity & API Token configuration block */}
        {showConfig && (
          <div className="p-5 bg-[#111318] border border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-[#1A1C20] border border-slate-800 text-slate-400 mt-1">
                  <ShieldCheck size={14} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">HARDWARE MATRIX RATING</h3>
                  <p className="text-[10px] text-slate-500 uppercase mt-0.5">Configure PV panel rating limits for efficiency index scaling</p>
                </div>
              </div>
              <div className="flex items-center gap-3 w-full sm:w-auto">
                <label className="text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap">Capacity Limit:</label>
                <div className="relative w-36">
                  <input
                    type="number"
                    value={systemCapacityW}
                    onChange={(e) => updateSystemCapacity(Math.max(100, parseInt(e.target.value) || 0))}
                    className="w-full text-xs font-mono font-bold bg-[#1A1C20] text-white border border-slate-800 pl-3 pr-10 py-2 focus:outline-none focus:border-yellow-500"
                  />
                  <span className="absolute right-3 top-2.5 text-[9px] font-bold text-slate-500">W</span>
                </div>
                <button
                  onClick={() => setShowConfig(false)}
                  className="text-[10px] font-bold bg-yellow-500 hover:bg-yellow-400 text-slate-950 px-4 py-2 transition-all uppercase cursor-pointer"
                >
                  COMMIT
                </button>
              </div>
            </div>

            {requiresToken && (
              <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-[#1A1C20] border border-slate-800 text-amber-400 mt-1">
                    <Lock size={14} />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-amber-300 uppercase tracking-wider">LAN API BEARER TOKEN</h4>
                    <p className="text-[10px] text-slate-500 uppercase mt-0.5">Server enforces API_TOKEN; enter token to authenticate /api/* requests</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <input
                    type="password"
                    value={apiTokenInput}
                    onChange={(e) => setApiTokenInput(e.target.value)}
                    placeholder="Paste API_TOKEN..."
                    className="w-full sm:w-56 text-xs font-mono bg-[#1A1C20] text-white border border-slate-800 px-3 py-2 focus:outline-none focus:border-amber-500"
                  />
                  <button
                    onClick={() => {
                      localStorage.setItem('sunny_api_token', apiTokenInput.trim());
                      window.location.reload();
                    }}
                    className="text-[10px] font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 px-4 py-2 transition-all uppercase cursor-pointer whitespace-nowrap"
                  >
                    SAVE TOKEN
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Dashboard Grid - Gauges and Summaries */}
        <div className={`grid grid-cols-1 ${systemMode === 'grid-tied' ? 'md:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'} gap-6`}>
          {/* Gauge 1: Solar input */}
          <MetricCard
            title="Solar panel production (DC)"
            value={latestLog ? (latestLog.solarWatts ?? 0).toLocaleString() : "0"}
            unit="W"
            icon={Sun}
            iconColor="text-yellow-500"
            iconBg="bg-yellow-500/10"
            description={latestLog
              ? (linkStatus?.batteryOnly
                  ? 'NOT REPORTED BY THIS UNIT\'S USB PORT'
                  : ((latestLog.solarVolts ?? 0) > 5 && (latestLog.solarAmps ?? 0) === 0 && (latestLog.solarWatts ?? 0) === 0)
                    ? `${(latestLog.solarVolts ?? 0).toFixed(1)}V  ·  Standby (Voc)`
                    : ((latestLog.solarVolts || latestLog.solarWatts)
                      ? `V: ${(latestLog.solarVolts ?? 0).toFixed(1)}V  ·  A: ${(latestLog.solarAmps ?? 0).toFixed(2)}A`
                      : 'NO PV INPUT DETECTED'))
              : "NO READINGS REGISTERED"}
          >
            <div className="flex justify-between items-baseline text-xs text-slate-400">
              <span className="uppercase text-[10px] font-semibold">PEAK DC PRODUCTION:</span>
              <span className="font-extrabold text-sm text-white">{(stats.peakSolarWatts ?? 0).toLocaleString()} W</span>
            </div>
            <div className="flex justify-between items-baseline text-xs text-slate-400 mt-1.5">
              <span className="uppercase text-[10px] font-semibold">AVERAGE DC POWER:</span>
              <span className="font-extrabold text-sm text-white">{(stats.avgSolarWatts ?? 0).toLocaleString()} W</span>
            </div>
            {(latestLog?.extra?.chargeStateLabel || latestLog?.extra?.pvBattChargeAmps !== undefined) && (
              <div className="flex justify-between items-baseline text-xs text-slate-400 mt-1.5 pt-1.5 border-t border-slate-800/70">
                <span className="uppercase text-[10px] font-semibold">MPPT STAGE / IBUCK:</span>
                <span className="font-extrabold text-xs text-yellow-400 font-mono">
                  {String(latestLog?.extra?.chargeStateLabel || '--')}
                  {typeof latestLog?.extra?.pvBattChargeAmps === 'number'
                    ? ` · ${latestLog.extra.pvBattChargeAmps.toFixed(1)}A`
                    : ''}
                </span>
              </div>
            )}
          </MetricCard>

          {/* Gauge 2: Inverter Output */}
          <MetricCard
            title={bypassMode
              ? "AC Mains Bypass To Load (AC)"
              : (systemMode === 'grid-tied' ? "Inverter Grid Output (AC)" : "Inverter Load Output (AC)")}
            value={latestLog ? (latestLog.inverterWatts ?? 0).toLocaleString() : "0"}
            unit="W"
            icon={Zap}
            iconColor="text-emerald-400"
            iconBg="bg-emerald-500/10"
            description={latestLog
              ? (linkStatus?.batteryOnly
                  ? 'NOT REPORTED BY THIS UNIT\'S USB PORT'
                  : ((latestLog.inverterVolts || latestLog.inverterWatts)
                    ? `V: ${(latestLog.inverterVolts ?? 0).toFixed(1)}V  ·  A: ${(latestLog.inverterAmps ?? 0).toFixed(2)}A`
                    : 'INVERTER IDLE - NO AC OUTPUT'))
              : "NO READINGS REGISTERED"}
          >
            <div className="flex justify-between items-baseline text-xs text-slate-400">
              <span className="uppercase text-[10px] font-semibold">PEAK AC LOAD:</span>
              <span className="font-extrabold text-sm text-white">{(stats.peakInverterWatts ?? 0).toLocaleString()} W</span>
            </div>
            <div className="flex justify-between items-baseline text-xs text-slate-400 mt-1.5">
              <span className="uppercase text-[10px] font-semibold">AVERAGE AC LOAD:</span>
              <span className="font-extrabold text-sm text-white">{(stats.avgInverterWatts ?? 0).toLocaleString()} W</span>
            </div>
            {typeof latestLog?.extra?.mode === 'string' && (
              <div className="flex justify-between items-baseline text-xs text-slate-400 mt-1.5 pt-1.5 border-t border-slate-800/70">
                <span className="uppercase text-[10px] font-semibold">INVERTER STATE:</span>
                <span className={`font-extrabold text-xs font-mono ${latestLog.extra.machineState === 10 ? 'text-rose-400' : bypassMode ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {latestLog.extra.mode}
                </span>
              </div>
            )}
          </MetricCard>

          {/* Gauge 3: Efficiency Circular Gauge */}
          <EfficiencyGauge
            title="Inverter Conversion Efficiency"
            value={latestLog ? (latestLog.efficiency ?? 0) : stats.avgEfficiency}
            lossW={latestLog ? (latestLog.lossWatts ?? 0) : (logs.length > 0 ? Math.round(stats.totalLossWatts / logs.length) : 0)}
          />

          {/* Gauge 4: Battery Storage (Conditional for Hybrid/Off-Grid) */}
          {systemMode !== 'grid-tied' && (() => {
            let batteryTypeLabel = 'Battery';
            try {
              const saved = localStorage.getItem('sunny_system_settings');
              if (saved) {
                const parsed = JSON.parse(saved);
                if (typeof parsed.batteryType === 'string' && parsed.batteryType.trim()) {
                  batteryTypeLabel = parsed.batteryType.trim();
                }
              }
            } catch {}
            return (
            <MetricCard
              title={`Battery Storage (${batteryTypeLabel} Bank)`}
              value={latestLog?.batterySoC !== undefined ? `${latestLog.batterySoC}` : "--"}
              unit="%"
              icon={TrendingUp}
              iconColor="text-yellow-500"
              iconBg="bg-yellow-500/10"
              description={
                latestLog
                  ? (() => {
                      const dispA = typeof latestLog.extra?.batteryDisplayAmps === 'number'
                        ? latestLog.extra.batteryDisplayAmps
                        : (latestLog.batteryAmps !== undefined ? -latestLog.batteryAmps : undefined);
                      if (dispA !== undefined) {
                        if (dispA > 0.2) return 'BANK STATUS: BATTERY CHARGING (+)';
                        if (dispA < -0.2) return 'BANK STATUS: BATTERY DISCHARGING (-)';
                        return 'BANK STATUS: IDLE';
                      }
                      if (isMainsBypass(latestLog)) return 'BANK STATUS: STANDBY (MAINS BYPASS)';
                      return `BANK STATUS: ${latestLog.solarWatts > (latestLog.inverterWatts + 150) ? 'BATTERY CHARGING (+)' : latestLog.solarWatts < latestLog.inverterWatts ? 'BATTERY DISCHARGING (-)' : 'STANDBY'}`;
                    })()
                  : 'NO INVERTER DATA - BRIDGE NOT REPORTING'
              }
            >
              <div className="w-full bg-slate-900 h-2 border border-slate-800 p-0.5 mt-2">
                <div 
                  className="bg-yellow-500 h-full transition-all duration-500"
                  style={{ width: `${latestLog?.batterySoC !== undefined ? Math.max(0, Math.min(100, latestLog.batterySoC)) : 0}%` }}
                />
              </div>
              <div className="flex justify-between items-baseline text-xs text-slate-400 mt-3">
                <span className="uppercase text-[10px] font-semibold">BANK VOLTS:</span>
                <span className="text-2xl font-mono font-extrabold text-yellow-400 tracking-tight">
                  {latestLog?.batteryVolts !== undefined ? `${latestLog.batteryVolts.toFixed(1)}V` : 'NO DATA'}
                </span>
              </div>
              <div className="flex justify-between items-baseline text-xs text-slate-400 mt-1.5">
                <span className="uppercase text-[10px] font-semibold">BANK CURRENT:</span>
                {(() => {
                  const dispA = typeof latestLog?.extra?.batteryDisplayAmps === 'number'
                    ? latestLog.extra.batteryDisplayAmps
                    : (latestLog?.batteryAmps !== undefined ? -latestLog.batteryAmps : undefined);
                  if (dispA === undefined) return <span className="font-extrabold text-sm text-white">--</span>;
                  if (Math.abs(dispA) < 0.2) return <span className="font-extrabold text-sm text-slate-400">IDLE (0.0 A)</span>;
                  if (dispA > 0) {
                    return <span className="font-extrabold text-sm text-emerald-400">CHARGING (+{dispA.toFixed(1)} A)</span>;
                  }
                  return <span className="font-extrabold text-sm text-amber-400">DISCHARGING (-{Math.abs(dispA).toFixed(1)} A)</span>;
                })()}
              </div>
              <div className="flex justify-between items-baseline text-xs text-slate-400 mt-1.5">
                <span className="uppercase text-[10px] font-semibold">INV / MPPT TEMP:</span>
                <span className="font-extrabold text-sm text-white font-mono">
                  {latestLog?.panelTemp !== undefined ? `${latestLog.panelTemp}°C` : '--'}
                  {typeof latestLog?.extra?.dcdcTempC === 'number' ? ` / ${latestLog.extra.dcdcTempC}°C` : ''}
                  {typeof latestLog?.extra?.batteryTempC === 'number' ? ` · B:${latestLog.extra.batteryTempC}°C` : ''}
                </span>
              </div>
            </MetricCard>
            );
          })()}
        </div>

        {/* Full inverter telemetry breakdown */}
        <div className="mt-6">
          <TelemetryBreakdown log={latestLog} logs={logs} />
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
            {/* Financial Savings Card */}
            <div className="bg-[#0A0B0D] border border-slate-800 p-5 flex flex-col justify-between h-full relative overflow-hidden">
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">SAVINGS REALIZED</span>
                  <div className="p-1.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                    <DollarSign size={13} />
                  </div>
                </div>
                
                <div className="border-l-2 border-emerald-500 pl-4 py-1">
                  <p className="text-4xl sm:text-5xl font-mono font-extrabold text-white tracking-tighter">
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

            {/* Carbon Offset Card */}
            <div className="bg-[#0A0B0D] border border-slate-800 p-5 flex flex-col justify-between h-full relative overflow-hidden">
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">CARBON MASS DEFLECTION</span>
                  <div className="p-1.5 bg-yellow-500/10 border border-yellow-500/20 text-yellow-500">
                    <Leaf size={13} />
                  </div>
                </div>
                
                <div className="border-l-2 border-yellow-500 pl-4 py-1">
                  <p className="text-4xl sm:text-5xl font-mono font-extrabold text-white tracking-tighter">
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
                      {totalKWh > 0 ? Number((totalKWh * 0.39 / 21.8).toFixed(1)) : 0} TREES DECLARED EQUIVALENT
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
              LOAD DEMO HISTORY (FAKE)
            </button>
          </div>
        )}

        {/* Top-Level Page Navigation */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
          <button
            onClick={() => setActivePage('dashboard')}
            className={`px-4 py-2 text-[10px] font-mono font-bold uppercase tracking-widest border transition-all cursor-pointer ${
              activePage === 'dashboard'
                ? 'bg-yellow-500 text-black border-yellow-400'
                : 'bg-[#111318] text-slate-400 border-slate-800 hover:text-white hover:border-slate-600'
            }`}
          >
            Live Dashboard &amp; Charts
          </button>
          <button
            onClick={() => setActivePage('events')}
            className={`px-4 py-2 text-[10px] font-mono font-bold uppercase tracking-widest border transition-all cursor-pointer ${
              activePage === 'events'
                ? 'bg-rose-500 text-black border-rose-400'
                : 'bg-[#111318] text-slate-400 border-slate-800 hover:text-white hover:border-slate-600'
            }`}
          >
            System Events &amp; Faults
          </button>
          <button
            onClick={() => setActivePage('manual')}
            className={`px-4 py-2 text-[10px] font-mono font-bold uppercase tracking-widest border transition-all cursor-pointer ${
              activePage === 'manual'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#111318] text-slate-400 border-slate-800 hover:text-white hover:border-slate-600'
            }`}
          >
            Manual Log &amp; History ({logs.length})
          </button>
          <button
            onClick={() => setActivePage('hardware')}
            className={`px-4 py-2 text-[10px] font-mono font-bold uppercase tracking-widest border transition-all cursor-pointer ${
              activePage === 'hardware'
                ? 'bg-amber-500 text-black border-amber-400'
                : 'bg-[#111318] text-slate-400 border-slate-800 hover:text-white hover:border-slate-600'
            }`}
          >
            ESP32 Firmware &amp; Wiring Guide
          </button>
        </div>

        {activePage === 'dashboard' && (
          <div className="space-y-8">
            <AnalyticsCharts logs={logs} />
            <AIAnalyst logs={logs} systemCapacityW={systemCapacityW} />
          </div>
        )}

        {activePage === 'events' && (
          <div className="w-full">
            <SystemEventsLog logs={logs} />
          </div>
        )}

        {activePage === 'manual' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-5 min-w-0">
                <InverterForm systemMode={systemMode} onAddLog={handleAddLog} />
              </div>
              <div className="lg:col-span-7 min-w-0">
                <div className="p-5 bg-[#111318] border border-slate-800 flex items-start gap-3">
                  <Info size={16} className="text-yellow-500 mt-0.5 shrink-0" />
                  <div>
                    <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider">Manual Telemetry &amp; Conversion Physics</h4>
                    <p className="text-[10px] text-slate-400 uppercase leading-relaxed mt-1.5">
                      Use this page to manually record inverter readings, inspect every raw sample written by the USB bridge, or clear/export historical logs. Live automated polling continues in the background.
                    </p>
                  </div>
                </div>
              </div>
            </div>
            <div className="w-full">
              <LogTable
                logs={logs}
                onDeleteLog={handleDeleteLog}
                onClearLogs={handleClearLogs}
              />
            </div>
          </div>
        )}

        {activePage === 'hardware' && (
          <div id="hardware-section" className="w-full scroll-mt-24">
            <HardwareIntegration onOpenUsbModal={() => setShowUsbModal(true)} />
          </div>
        )}

      </main>

      {/* Desktop App Installation Modal */}
      <DesktopInstallModal 
        isOpen={showInstallModal} 
        onClose={() => setShowInstallModal(false)} 
      />

      {/* Supported Connection Methods Explorer Modal */}
      <SettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        initialTab={settingsInitialTab}
        onOpenUsbModal={() => setShowUsbModal(true)}
        onOpenConnectionMethodsModal={() => setShowConnectionMethodsModal(true)}
        onUtilityRateChange={(rate) => setUtilityRate(rate)}
        onSolarCapacityChange={(watts) => updateSystemCapacity(watts)}
        onVisualsChange={(v) => setVisuals(v)}
        onOpenSetupWizard={() => setShowFirstRunWizard(true)}
      />

      <FirstRunWizard
        isOpen={showFirstRunWizard}
        onClose={() => setShowFirstRunWizard(false)}
        onComplete={({ maxSolarArrayWatts, utilityRate: rate }) => {
          updateSystemCapacity(maxSolarArrayWatts);
          setUtilityRate(rate);
        }}
      />

      <ConnectionMethodsModal 
        isOpen={showConnectionMethodsModal} 
        onClose={() => setShowConnectionMethodsModal(false)} 
        onOpenUsbModal={() => setShowUsbModal(true)}
      />

      {/* PowMr 24V 3000W Inverter USB Direct Link Console Modal */}
      <UsbInverterModal
        isOpen={showUsbModal}
        onClose={() => setShowUsbModal(false)}
        onNewLog={handleAddLog}
        systemMode={systemMode}
      />
    </div>
  );
}
