import React, { useEffect, useState } from 'react';
import { X, Settings, Battery, Clock, Sliders, ShieldAlert, CheckCircle2, AlertTriangle, RefreshCw, Wifi, Usb, Radio, Lock, Unlock, BookOpen, Sun, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { DarkSelect } from './DarkSelect';
import {
  PROTOCOLS,
  DEFAULT_PROTOCOL_ID,
  DEFAULT_MODEL_ID,
  getModelsForProtocol,
  getModelById,
  getProtocolById,
  type ProtocolId,
} from '../lib/inverters';
import {
  BATTERY_TYPE_OPTIONS,
  BMS_PROTOCOL_OPTIONS,
  DEFAULT_POWMR_HARDWARE_SETTINGS,
  LEAD_ACID_BATTERY_TABLE,
  LEAD_ACID_BATTERY_TABLE_COLUMNS,
  LITHIUM_BATTERY_TABLE,
  LITHIUM_BATTERY_TABLE_COLUMNS,
  POWMR_MANUAL_SETTINGS,
  SOLAR_MODE_PRESETS,
  buildPowMrModbusWrites,
  validatePowMrVoltages,
  type InverterWriteItem,
  type ParameterCategory,
  type PowMrHardwareSettings,
  type SolarModePreset,
} from '../lib/powmrParameters';

export interface SystemSettings extends PowMrHardwareSettings {
  connectionMethod: 'esp32_wifi' | 'usb_bridge' | 'web_serial' | 'rs485' | 'manual';
  inverterProtocol: ProtocolId;
  inverterModelId: string;
  inverterModel: string;
  batteryType: 'LiFePO4' | 'AGM' | 'Gel' | 'Flooded' | 'User';
  batteryNominalVolts: number;
  batteryCapacityAh: number;
  maxSolarArrayWatts: number;
  utilityRate: number;
  dateTime: string;
  timezone: string;
  // Weather & Solar Forecast API
  weatherProvider: 'open-meteo' | 'openweathermap' | 'disabled';
  weatherLat: number;
  weatherLon: number;
  weatherApiKey: string;
  // Display & Accessibility
  uiScale: 'normal' | 'large' | 'xlarge';
  pageWidth: 'standard' | 'wide' | 'full';
  highContrast: boolean;
}

const DEFAULT_SETTINGS: SystemSettings = {
  connectionMethod: 'esp32_wifi',
  inverterProtocol: DEFAULT_PROTOCOL_ID,
  inverterModelId: DEFAULT_MODEL_ID,
  inverterModel: 'PowMr LMV3K24V-H (24V 3000W Hybrid)',
  batteryType: 'LiFePO4',
  batteryNominalVolts: 24,
  batteryCapacityAh: 100,
  maxSolarArrayWatts: 2400,
  utilityRate: 0.16,
  dateTime: new Date().toISOString().slice(0, 16),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  weatherProvider: 'open-meteo',
  weatherLat: 43.6156,
  weatherLon: -84.2472,
  weatherApiKey: '',
  uiScale: 'normal',
  pageWidth: 'standard',
  highContrast: false,
  ...DEFAULT_POWMR_HARDWARE_SETTINGS,
};

export type SettingsTabId = 'connection' | 'system' | 'inverter' | 'battery' | 'manual';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  apiToken?: string;
  initialTab?: SettingsTabId;
  onOpenUsbModal?: () => void;
  onOpenConnectionMethodsModal?: () => void;
  onUtilityRateChange?: (rate: number) => void;
  onSolarCapacityChange?: (watts: number) => void;
  onVisualsChange?: (visuals: {
    uiScale: 'normal' | 'large' | 'xlarge';
    pageWidth: 'standard' | 'wide' | 'full';
    highContrast: boolean;
  }) => void;
  onOpenSetupWizard?: () => void;
}

const FieldHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="text-[9px] text-slate-500 block mt-0.5 leading-tight">{children}</span>
);

const SettingTag: React.FC<{ no: string; reg?: string; warn?: string }> = ({ no, reg, warn }) => (
  <span className="inline-flex items-center gap-1 mr-1.5 align-middle">
    <span className="px-1 py-0.2 bg-yellow-500/15 border border-yellow-500/40 text-yellow-300 font-mono text-[9px] font-bold">
      [{no}]
    </span>
    {reg && <span className="text-[9px] font-mono text-slate-500">{reg}</span>}
    {warn && (
      <span className="px-1 py-0.2 bg-amber-500/15 border border-amber-500/40 text-amber-300 font-mono text-[8px] uppercase">
        {warn}
      </span>
    )}
  </span>
);

export const SettingsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  apiToken,
  initialTab = 'connection',
  onOpenUsbModal,
  onOpenConnectionMethodsModal,
  onUtilityRateChange,
  onSolarCapacityChange,
  onVisualsChange,
  onOpenSetupWizard,
}) => {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  const [settings, setSettings] = useState<SystemSettings>(() => {
    try {
      const saved = localStorage.getItem('sunny_system_settings');
      return saved ? { ...DEFAULT_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  const [saving, setSaving] = useState(false);
  const [pushingInverter, setPushingInverter] = useState(false);
  const [writesUnlocked, setWritesUnlocked] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    scope: 'inverter' | 'battery';
    writes: InverterWriteItem[];
    selectedAddrs: number[];
  } | null>(null);
  const [manualSearch, setManualSearch] = useState('');
  const [manualCategory, setManualCategory] = useState<'all' | ParameterCategory>('all');
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [showRawDebug, setShowRawDebug] = useState(false);
  const [expectedSpec, setExpectedSpec] = useState<{
    frameFormat: string;
    sampleRawFrame: string;
  } | null>(null);
  const [rawInput, setRawInput] = useState('');
  const [esp32Host, setEsp32Host] = useState('');
  const [discoveredServerUrl, setDiscoveredServerUrl] = useState<string>('');
  const [discoveredBridges, setDiscoveredBridges] = useState<Array<{
    ip: string;
    protocol: string;
    baud: number;
    transport: string;
    online: boolean;
    lastSeenAt: string;
  }>>([]);
  const [comparingRaw, setComparingRaw] = useState(false);
  const [compareResult, setCompareResult] = useState<{
    ok: boolean;
    parseSuccess: boolean;
    parseError?: string;
    summary: { passed: number; warnings: number; mismatches: number; missing: number };
    rows: Array<{
      field: string;
      expectedRange: string;
      expectedSample: string;
      actualValue: string;
      status: 'OK' | 'WARN' | 'MISMATCH' | 'MISSING';
      hint?: string;
    }>;
  } | null>(null);

  useEffect(() => {
    if (!showRawDebug) return;
    apiFetch(
      `/api/debug/expected?protocolId=${encodeURIComponent(settings.inverterProtocol)}&modelId=${encodeURIComponent(settings.inverterModelId)}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.expected) setExpectedSpec(d.expected);
      })
      .catch(() => {});
  }, [showRawDebug, settings.inverterProtocol, settings.inverterModelId]);

  const handleFetchEsp32Raw = async () => {
    setComparingRaw(true);
    setStatus(null);
    try {
      const r = await apiFetch('/api/debug/fetch-esp32', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ esp32Host }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      if (d?.esp32?.rawFrame) {
        setRawInput(d.esp32.rawFrame);
        setCompareResult(null);
        const espProto = d.esp32.protocol as ProtocolId | undefined;
        if (espProto && espProto !== settings.inverterProtocol) {
          const models = getModelsForProtocol(espProto);
          const first = models[0];
          setSettings((prev) => ({
            ...prev,
            inverterProtocol: espProto,
            inverterModelId: first ? first.id : prev.inverterModelId,
            inverterModel: first ? first.displayName : prev.inverterModel,
          }));
        }
        setStatus({ type: 'ok', msg: `Fetched live raw frame from ${esp32Host} (${espProto || 'unknown'}).` });
      } else {
        setStatus({ type: 'err', msg: 'ESP32 responded, but rawFrame is empty (wait for first inverter poll or flash latest firmware).' });
      }
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Failed to fetch from ESP32.' });
    } finally {
      setComparingRaw(false);
    }
  };

  const handleCompareRaw = async () => {
    if (!rawInput.trim()) return;
    setComparingRaw(true);
    setStatus(null);
    try {
      const r = await apiFetch('/api/debug/compare', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          protocolId: settings.inverterProtocol,
          modelId: settings.inverterModelId,
          frame: rawInput,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      setCompareResult(d);
    } catch (e: any) {
      setStatus({ type: 'err', msg: e?.message || 'Compare failed.' });
    } finally {
      setComparingRaw(false);
    }
  };

  const authHeaders = (): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const tok = apiToken || localStorage.getItem('sunny_api_token') || '';
    if (tok) h['Authorization'] = `Bearer ${tok}`;
    return h;
  };

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setStatus(null);
    apiFetch('/api/settings', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.settings) {
          setSettings((prev) => ({ ...prev, ...data.settings }));
        }
      })
      .catch(() => {});
    apiFetch('/api/discovery/bridges')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.serverUrl) setDiscoveredServerUrl(d.serverUrl);
        if (Array.isArray(d?.bridges)) {
          setDiscoveredBridges(d.bridges);
          if (d.bridges.length > 0 && d.bridges[0].ip) {
            setEsp32Host(d.bridges[0].ip);
          }
        }
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const update = <K extends keyof SystemSettings>(key: K, val: SystemSettings[K]) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: val };
      if ((key === 'uiScale' || key === 'pageWidth' || key === 'highContrast') && onVisualsChange) {
        onVisualsChange({
          uiScale: next.uiScale,
          pageWidth: next.pageWidth,
          highContrast: next.highContrast,
        });
      }
      return next;
    });
  };

  const syncBrowserTime = () => {
    const now = new Date();
    const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    update('dateTime', localIso);
    update('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  };

  const saveSystemSettings = async () => {
    setSaving(true);
    setStatus(null);
    try {
      localStorage.setItem('sunny_system_settings', JSON.stringify(settings));
      if (onUtilityRateChange) onUtilityRateChange(settings.utilityRate);
      if (onSolarCapacityChange && settings.maxSolarArrayWatts > 0) onSolarCapacityChange(settings.maxSolarArrayWatts);
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ settings }),
      });
      if (res.status === 401) {
        throw new Error('HTTP 401 (Unauthorized) — server requires API_TOKEN. Enter it in the API token box or restart the server if disabled in .env.local.');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({ type: 'ok', msg: 'System settings saved.' });
    } catch (err: any) {
      setStatus({ type: 'ok', msg: `Saved locally (server sync: ${err?.message || 'offline'}).` });
    } finally {
      setSaving(false);
    }
  };

  const applySolarPreset = (preset: SolarModePreset) => {
    setSettings((prev) => ({ ...prev, ...preset.patch }));
    setStatus({
      type: 'ok',
      msg: `Loaded preset "${preset.name}". Review values, unlock hardware writes below, and click Review & Apply to push to inverter.`,
    });
  };

  const buildWrites = (scope: 'inverter' | 'battery'): InverterWriteItem[] =>
    buildPowMrModbusWrites(scope, settings);

  const defaultSelectedAddrs = (writes: InverterWriteItem[]): number[] =>
    writes
      .filter((w) => {
        if (w.standbyOnly || w.oneShotAction) return false;
        if (w.bmsOnly && settings.rs485CommMode === 0) return false;
        return true;
      })
      .map((w) => w.addr);

  const requestInverterWrite = (scope: 'inverter' | 'battery') => {
    setStatus(null);
    if (!writesUnlocked) {
      setStatus({ type: 'err', msg: 'Hardware writes are locked (Read-Only Mode). Unlock writes below first.' });
      return;
    }
    const err = validatePowMrVoltages(settings, settings.batteryNominalVolts);
    if (err) {
      setStatus({ type: 'err', msg: `Validation blocked write: ${err}` });
      return;
    }
    const writes = buildWrites(scope);
    setPendingConfirm({
      scope,
      writes,
      selectedAddrs: defaultSelectedAddrs(writes),
    });
  };

  const toggleConfirmAddr = (addr: number) => {
    setPendingConfirm((prev) => {
      if (!prev) return prev;
      const exists = prev.selectedAddrs.includes(addr);
      return {
        ...prev,
        selectedAddrs: exists
          ? prev.selectedAddrs.filter((a) => a !== addr)
          : [...prev.selectedAddrs, addr],
      };
    });
  };

  const pushInverterSettings = async () => {
    if (!pendingConfirm) return;
    const chosen = pendingConfirm.writes.filter((w) => pendingConfirm.selectedAddrs.includes(w.addr));
    if (chosen.length === 0) {
      setStatus({ type: 'err', msg: 'Select at least one register to write.' });
      return;
    }
    setPushingInverter(true);
    setPendingConfirm(null);
    setStatus(null);
    try {
      const writes = chosen.map(({ addr, value, settingNo, label }) => ({
        addr,
        value,
        label: `[${settingNo}] ${label}`,
      }));

      localStorage.setItem('sunny_system_settings', JSON.stringify(settings));
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ settings, inverterWrites: writes }),
      });
      if (res.status === 401) {
        throw new Error('HTTP 401 (Unauthorized) — server requires API_TOKEN. Enter it in the API token box or restart the server if disabled in .env.local.');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({
        type: 'ok',
        msg: `Queued ${writes.length} Modbus 0x06 register writes for the bridge (60s TTL). They will apply on the next poll (~3–5s).`,
      });
    } catch (err: any) {
      setStatus({ type: 'err', msg: `Failed to queue inverter writes: ${err?.message || 'error'}` });
    } finally {
      setPushingInverter(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4">
      <div className="bg-[#0e1015] border border-slate-800 w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Settings className="w-4 h-4 text-yellow-500" />
            <h2 className="text-xs font-bold uppercase tracking-widest text-white">System &amp; Inverter Settings</h2>
            <span className="hidden sm:inline text-[9px] font-mono px-1.5 py-0.5 bg-slate-800 border border-slate-700 text-slate-300">
              PowMr LMV3K24V-H · Full [00]–[62] Map
            </span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap border-b border-slate-800 bg-[#12151d] px-5 gap-1.5">
          <button
            onClick={() => setTab('connection')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'connection' ? 'border-sky-400 text-sky-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" /> Connection
          </button>
          <button
            onClick={() => setTab('system')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'system' ? 'border-yellow-500 text-yellow-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Battery className="w-3.5 h-3.5" /> System &amp; Array
          </button>
          <button
            onClick={() => setTab('inverter')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'inverter' ? 'border-emerald-400 text-emerald-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" /> Inverter &amp; AC ([01]–[38])
          </button>
          <button
            onClick={() => setTab('battery')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'battery' ? 'border-amber-400 text-amber-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" /> Battery &amp; BMS ([08]–[62])
          </button>
          <button
            onClick={() => setTab('manual')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 cursor-pointer ${
              tab === 'manual' ? 'border-purple-400 text-purple-300' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" /> Manual Tables (00–62)
          </button>
        </div>

        <div className="p-5 space-y-5 text-xs overflow-y-auto flex-1">
          {tab === 'connection' && (
            <section className="space-y-4">
              {/* Protocol & Model Profile Selector */}
              <div className="p-3.5 bg-[#12151d] border border-slate-700/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-yellow-400">
                    Inverter Protocol &amp; Model Profile
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[9px] font-bold uppercase px-1.5 py-0.5 border ${
                        getProtocolById(settings.inverterProtocol).status === 'supported'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      }`}
                    >
                      {getProtocolById(settings.inverterProtocol).status}
                    </span>
                    {getProtocolById(settings.inverterProtocol).esp32Supported && (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 border bg-sky-500/15 text-sky-300 border-sky-500/40">
                        ESP32 Universal FW
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Protocol Family</span>
                    <DarkSelect
                      value={settings.inverterProtocol}
                      onChange={(e) => {
                        const nextProto = e.target.value as ProtocolId;
                        const models = getModelsForProtocol(nextProto);
                        const first = models[0];
                        setCompareResult(null);
                        setSettings((prev) => ({
                          ...prev,
                          inverterProtocol: nextProto,
                          inverterModelId: first ? first.id : prev.inverterModelId,
                          inverterModel: first ? first.displayName : prev.inverterModel,
                          batteryNominalVolts: first ? first.nominalVolts : prev.batteryNominalVolts,
                        }));
                      }}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-2 text-slate-200 font-mono"
                    >
                      {PROTOCOLS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.shortName} ({p.defaultBaud} baud){p.status === 'beta' ? ' — Beta' : ''}
                        </option>
                      ))}
                    </DarkSelect>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Model Profile</span>
                    <DarkSelect
                      value={settings.inverterModelId}
                      onChange={(e) => {
                        const m = getModelById(e.target.value);
                        setSettings((prev) => ({
                          ...prev,
                          inverterModelId: m.id,
                          inverterModel: m.displayName,
                          batteryNominalVolts: m.nominalVolts,
                        }));
                      }}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-2 text-slate-200 font-mono"
                    >
                      {getModelsForProtocol(settings.inverterProtocol).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                    </DarkSelect>
                  </label>
                </div>
                <div className="text-[10px] text-slate-400 font-mono leading-relaxed">
                  {getProtocolById(settings.inverterProtocol).description}{' '}
                  <span className="text-slate-300">
                    ({getProtocolById(settings.inverterProtocol).transport} · Rated {getModelById(settings.inverterModelId).ratedAcWatts}W AC / {getModelById(settings.inverterModelId).nominalVolts}V DC)
                  </span>
                </div>

                {/* Collapsible Protocol Debug & Raw Compare */}
                <div className="pt-1 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowRawDebug((v) => !v)}
                    className="text-[10px] font-bold uppercase tracking-wider text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    {showRawDebug ? '▾ Hide' : '▸ Open'} Raw Output Inspector &amp; Expected-vs-Actual Compare
                  </button>

                  {showRawDebug && (
                    <div className="mt-3 space-y-3 text-[10px] font-mono">
                      {expectedSpec && (
                        <div className="p-2.5 bg-[#0b0d12] border border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-300 font-bold uppercase">Expected Raw Format ({settings.inverterProtocol})</span>
                            <button
                              type="button"
                              onClick={() => setRawInput(expectedSpec.sampleRawFrame)}
                              className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-yellow-300 border border-slate-700 uppercase cursor-pointer"
                            >
                              Load Sample
                            </button>
                          </div>
                          <div className="text-slate-400">{expectedSpec.frameFormat}</div>
                          <pre className="p-2 bg-black/60 border border-slate-800 text-emerald-300 overflow-x-auto whitespace-pre-wrap break-all max-h-24">
                            {expectedSpec.sampleRawFrame}
                          </pre>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={esp32Host}
                          onChange={(e) => setEsp32Host(e.target.value)}
                          placeholder="ESP32 IP (e.g. 192.168.1.145)"
                          className="flex-1 min-w-[160px] bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200"
                        />
                        <button
                          type="button"
                          onClick={handleFetchEsp32Raw}
                          disabled={comparingRaw}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-sky-300 font-bold uppercase cursor-pointer disabled:opacity-50"
                        >
                          Fetch Live from ESP32
                        </button>
                      </div>

                      <textarea
                        rows={3}
                        value={rawInput}
                        onChange={(e) => setRawInput(e.target.value)}
                        placeholder="Paste raw inverter frame / register dump here, or click 'Fetch Live from ESP32'..."
                        className="w-full bg-[#0b0d12] border border-slate-700 p-2 text-slate-200 font-mono text-[10px]"
                      />

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">Compares wire parsing &amp; checks for 10x/100x scaling mismatches against {getModelById(settings.inverterModelId).displayName}.</span>
                        <button
                          type="button"
                          onClick={handleCompareRaw}
                          disabled={comparingRaw || !rawInput.trim()}
                          className="px-3 py-1.5 bg-yellow-500 hover:bg-yellow-400 text-black font-bold uppercase cursor-pointer disabled:opacity-50"
                        >
                          {comparingRaw ? 'Comparing...' : 'Compare Actual vs Expected'}
                        </button>
                      </div>

                      {compareResult && (
                        <div className="p-2.5 bg-[#0b0d12] border border-slate-800 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className={`font-bold uppercase ${compareResult.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {compareResult.ok ? 'PASS — All Fields Within Expected Spec' : (compareResult.parseError || 'MISMATCHES DETECTED')}
                            </span>
                            <span className="text-slate-400">
                              OK: {compareResult.summary.passed} · WARN: {compareResult.summary.warnings} · MISMATCH: {compareResult.summary.mismatches}
                            </span>
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-slate-800 text-slate-400 uppercase">
                                  <th className="py-1 pr-2">Field</th>
                                  <th className="py-1 pr-2">Expected Range</th>
                                  <th className="py-1 pr-2">Sample</th>
                                  <th className="py-1 pr-2">Actual</th>
                                  <th className="py-1">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {compareResult.rows.map((row) => (
                                  <tr key={row.field} className="border-b border-slate-800/60">
                                    <td className="py-1 pr-2 text-slate-200">{row.field}</td>
                                    <td className="py-1 pr-2 text-slate-400">{row.expectedRange}</td>
                                    <td className="py-1 pr-2 text-slate-500">{row.expectedSample}</td>
                                    <td className="py-1 pr-2 text-white font-bold">{row.actualValue}</td>
                                    <td className="py-1">
                                      <span
                                        className={`px-1.5 py-0.5 font-bold uppercase ${
                                          row.status === 'OK'
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : row.status === 'WARN'
                                            ? 'bg-amber-500/15 text-amber-300'
                                            : row.status === 'MISSING'
                                            ? 'bg-slate-700/40 text-slate-400'
                                            : 'bg-rose-500/20 text-rose-300'
                                        }`}
                                      >
                                        {row.status}
                                      </span>
                                      {row.hint && <div className="text-[9px] text-amber-300 mt-0.5">{row.hint}</div>}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Active Connection Method</span>
                <DarkSelect
                  value={settings.connectionMethod}
                  onChange={(e) => update('connectionMethod', e.target.value as SystemSettings['connectionMethod'])}
                  className="w-full bg-[#151821] border border-slate-700 px-2.5 py-2 text-slate-200 font-mono"
                >
                  <option value="esp32_wifi">ESP32-S3 Wi-Fi USB-OTG (Wireless — Recommended)</option>
                  <option value="usb_bridge">Direct USB Bridge (Local Python Service)</option>
                  <option value="web_serial">Browser Web Serial (Direct USB-B)</option>
                  <option value="rs485">RS485 / Modbus RTU Dongle</option>
                  <option value="manual">Manual Entry Only</option>
                </DarkSelect>
                <FieldHint>Choose how telemetry is ingested into Sunny Side Up. Wireless ESP32-S3 POSTs directly to this server over Wi-Fi.</FieldHint>
              </label>

              <div className="p-3.5 bg-[#151821] border border-slate-800 space-y-2 font-mono text-[10px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-emerald-400 font-bold uppercase tracking-wider">Auto-Discovery &amp; Wireless Endpoint Ready</span>
                  <span className="text-[9px] px-1.5 py-0.5 bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 uppercase">UDP :41337 Active</span>
                </div>
                <div className="text-slate-300">
                  Server LAN URL: <span className="text-yellow-400">{discoveredServerUrl ? `${discoveredServerUrl}/api/logs` : `${window.location.origin}/api/logs`}</span>
                </div>
                <div className="text-slate-400">
                  Zero-Config Pairing: ESP32-S3 bridges automatically find this server on your LAN (fallback AP: <span className="text-slate-200">SunnySideUp-ESP32</span> at http://192.168.4.1/setup).
                </div>
                {discoveredBridges.length > 0 ? (
                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    <div className="text-[9px] font-bold uppercase text-sky-400">Discovered ESP32-S3 Bridges on LAN ({discoveredBridges.length})</div>
                    {discoveredBridges.map((b) => (
                      <div key={b.ip} className="flex flex-wrap items-center justify-between gap-2 p-2 bg-[#0d1016] border border-slate-800">
                        <div>
                          <span className="text-white font-bold">{b.ip}</span>
                          <span className="text-slate-400 ml-2">{b.protocol} · {b.transport}</span>
                          <span className={`ml-2 px-1 py-0.5 text-[9px] uppercase ${b.online ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
                            {b.online ? 'Inverter Online' : 'Waiting for Inverter'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <a
                            href={`http://${b.ip}/setup`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 uppercase"
                          >
                            Setup
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setEsp32Host(b.ip);
                              setShowRawDebug(true);
                            }}
                            className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-yellow-300 uppercase cursor-pointer"
                          >
                            Inspect Raw
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[9px] text-slate-500 pt-1">
                    Listening for ESP32-S3 auto-discovery beacons on UDP port 41337...
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex gap-2">
                  {onOpenUsbModal && (
                    <button
                      type="button"
                      onClick={() => { onClose(); onOpenUsbModal(); }}
                      className="px-3 py-1.5 bg-yellow-500/15 hover:bg-yellow-500/25 border border-yellow-500/40 text-yellow-300 font-mono text-[10px] font-bold uppercase flex items-center gap-1.5"
                    >
                      <Usb className="w-3.5 h-3.5" /> Open Web Serial
                    </button>
                  )}
                  {onOpenConnectionMethodsModal && (
                    <button
                      type="button"
                      onClick={() => { onClose(); onOpenConnectionMethodsModal(); }}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-mono text-[10px] font-bold uppercase flex items-center gap-1.5"
                    >
                      <Radio className="w-3.5 h-3.5" /> All Connection Guides
                    </button>
                  )}
                </div>
                <button
                  onClick={saveSystemSettings}
                  disabled={saving}
                  className="px-4 py-1.5 bg-sky-500 hover:bg-sky-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Connection Method'}
                </button>
              </div>
            </section>
          )}

          {tab === 'system' && (
            <section className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Battery Type</span>
                  <DarkSelect
                    value={settings.batteryType}
                    onChange={(e) => update('batteryType', e.target.value as SystemSettings['batteryType'])}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value="LiFePO4">LiFePO4 (Lithium Iron Phosphate)</option>
                    <option value="AGM">AGM (Sealed Lead Acid)</option>
                    <option value="Gel">Gel</option>
                    <option value="Flooded">Flooded Lead Acid</option>
                    <option value="User">User / Custom</option>
                  </DarkSelect>
                  <FieldHint>Chemistry of your battery bank (used for dashboard health &amp; charge recommendations).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Nominal Bank Voltage</span>
                  <DarkSelect
                    value={settings.batteryNominalVolts}
                    onChange={(e) => update('batteryNominalVolts', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={12}>12V</option>
                    <option value={24}>24V</option>
                    <option value={48}>48V</option>
                  </DarkSelect>
                  <FieldHint>Nominal DC voltage of your battery bank (24V for PowMr LMV3K24V-H).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Battery Capacity (Ah)</span>
                  <input
                    type="number"
                    min={10}
                    max={2000}
                    value={settings.batteryCapacityAh}
                    onChange={(e) => update('batteryCapacityAh', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  />
                  <FieldHint>Total usable Amp-hour rating of your battery bank (register 0xE002).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Max Solar Array Size (W)</span>
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    step={50}
                    value={settings.maxSolarArrayWatts}
                    onChange={(e) => update('maxSolarArrayWatts', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  />
                  <FieldHint>Total rated wattage of your installed PV panels.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Utility Rate ($ / kWh)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.01}
                    value={settings.utilityRate}
                    onChange={(e) => update('utilityRate', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  />
                  <FieldHint>Local grid electricity cost used to calculate solar savings.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Date &amp; Time</span>
                  <div className="flex gap-1.5">
                    <input
                      type="datetime-local"
                      value={settings.dateTime}
                      onChange={(e) => update('dateTime', e.target.value)}
                      className="flex-1 bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono"
                    />
                    <button
                      type="button"
                      onClick={syncBrowserTime}
                      title="Sync to current browser time"
                      className="px-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                    >
                      <Clock className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <FieldHint>Reference system clock ({settings.timezone}). Click clock icon to sync.</FieldHint>
                </label>

                {/* Weather & Solar Forecast API */}
                <div className="sm:col-span-2 pt-3 mt-1 border-t border-slate-800/80">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-sky-400 block mb-2.5">
                    Weather &amp; Solar Irradiance Forecast API
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Provider</span>
                      <DarkSelect
                        value={settings.weatherProvider}
                        onChange={(e) => update('weatherProvider', e.target.value as SystemSettings['weatherProvider'])}
                        className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                      >
                        <option value="open-meteo">Open-Meteo (Free, No Key)</option>
                        <option value="openweathermap">OpenWeatherMap (API Key)</option>
                        <option value="disabled">Disabled</option>
                      </DarkSelect>
                      <FieldHint>Open-Meteo includes free hourly solar W/m² &amp; cloud cover.</FieldHint>
                    </label>
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Latitude</span>
                      <input
                        type="number"
                        step={0.0001}
                        value={settings.weatherLat}
                        onChange={(e) => update('weatherLat', Number(e.target.value))}
                        className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                      />
                      <FieldHint>Decimal degrees (e.g. 43.6156).</FieldHint>
                    </label>
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Longitude</span>
                      <input
                        type="number"
                        step={0.0001}
                        value={settings.weatherLon}
                        onChange={(e) => update('weatherLon', Number(e.target.value))}
                        className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                      />
                      <FieldHint>Decimal degrees (e.g. -84.2472).</FieldHint>
                    </label>
                    {settings.weatherProvider === 'openweathermap' && (
                      <label className="block sm:col-span-3">
                        <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">OpenWeatherMap API Key</span>
                        <input
                          type="password"
                          value={settings.weatherApiKey}
                          onChange={(e) => update('weatherApiKey', e.target.value)}
                          placeholder="Paste your OpenWeatherMap API key..."
                          className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                        />
                        <FieldHint>Stored locally in data/settings.json.</FieldHint>
                      </label>
                    )}
                  </div>
                </div>

                {/* Display & Accessibility */}
                <div className="sm:col-span-2 pt-3 mt-1 border-t border-slate-800/80">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 block mb-2.5">
                    Display &amp; Accessibility
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Text &amp; UI Scale</span>
                      <DarkSelect
                        value={settings.uiScale}
                        onChange={(e) => update('uiScale', e.target.value as SystemSettings['uiScale'])}
                        className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                      >
                        <option value="normal">100% (Standard)</option>
                        <option value="large">115% (Large Text)</option>
                        <option value="xlarge">130% (Extra Large)</option>
                      </DarkSelect>
                      <FieldHint>Scales all fonts, cards, and buttons proportionally.</FieldHint>
                    </label>
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Page Width</span>
                      <DarkSelect
                        value={settings.pageWidth}
                        onChange={(e) => update('pageWidth', e.target.value as SystemSettings['pageWidth'])}
                        className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                      >
                        <option value="standard">Standard (1280px)</option>
                        <option value="wide">Wide (1600px)</option>
                        <option value="full">Full Screen (100%)</option>
                      </DarkSelect>
                      <FieldHint>Great for ultrawide monitors or kiosk screens.</FieldHint>
                    </label>
                    <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer self-end">
                      <input
                        type="checkbox"
                        checked={settings.highContrast}
                        onChange={(e) => update('highContrast', e.target.checked)}
                        className="mt-0.5 accent-emerald-500"
                      />
                      <span>
                        <span className="text-[10px] font-bold uppercase text-slate-200 block">High Contrast</span>
                        <FieldHint>Brighter labels &amp; stronger borders for easier reading.</FieldHint>
                      </span>
                    </label>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between pt-2">
                {onOpenSetupWizard ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSetupWizard();
                    }}
                    className="px-3 py-1.5 bg-[#151821] hover:bg-slate-800 border border-slate-700 text-slate-300 font-bold uppercase tracking-wider text-[10px] cursor-pointer"
                  >
                    Re-run First-Run Setup Wizard
                  </button>
                ) : <span />}
                <button
                  onClick={saveSystemSettings}
                  disabled={saving}
                  className="px-4 py-1.5 bg-yellow-500 hover:bg-yellow-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save System Settings'}
                </button>
              </div>
            </section>
          )}

          {tab === 'inverter' && (
            <section className="space-y-5">
              {/* Quick Solar-Utilization Presets */}
              <div className="p-3.5 bg-emerald-950/20 border border-emerald-500/30 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-300 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-yellow-400" />
                    Solar Utilization &amp; Switching Quick Presets (Fixes Mains-Starving-Solar)
                  </span>
                  <button
                    type="button"
                    onClick={() => setTab('manual')}
                    className="text-[9px] font-mono uppercase text-purple-300 hover:text-purple-200 underline cursor-pointer"
                  >
                    View Manual Tables [00]–[62] →
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {SOLAR_MODE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applySolarPreset(preset)}
                      className="text-left p-2.5 bg-[#12151d] hover:bg-[#171b26] border border-slate-700/80 hover:border-emerald-500/50 transition-colors cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold text-white">{preset.name}</span>
                        <span className="text-[8px] font-mono font-bold px-1.5 py-0.5 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shrink-0">
                          {preset.badge}
                        </span>
                      </div>
                      <p className="text-[9px] text-slate-400 leading-snug">{preset.summary}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Group 1: Power Source & Switching */}
              <div className="space-y-3">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 border-b border-slate-800 pb-1">
                  1. Power Source Priority &amp; Solar/Mains Switching
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="01" reg="0xE204" /> Output Source Priority
                    </span>
                    <DarkSelect
                      value={settings.outputSourcePriority}
                      onChange={(e) => update('outputSourcePriority', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={0}>0 — SOL (Solar First → Battery → Utility)</option>
                      <option value={1}>1 — UTI (Utility First / Mains Bypass Default)</option>
                      <option value={2}>2 — SBU (Solar → Battery → Utility)</option>
                    </DarkSelect>
                    <FieldHint>Use SBU or SOL to discharge battery &amp; harvest solar. Factory default UTI keeps loads on mains.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="06" reg="0xE20F" /> Charger Source Priority
                    </span>
                    <DarkSelect
                      value={settings.chargerSourcePriority}
                      onChange={(e) => update('chargerSourcePriority', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={0}>0 — CSO (PV Priority; Mains if PV fails / at night)</option>
                      <option value={1}>1 — CUB (Mains Priority; PV only if grid fails)</option>
                      <option value={2}>2 — SNU (PV + Mains Hybrid Default)</option>
                      <option value={3}>3 — OSO (Only Solar — No Mains Charging)</option>
                    </DarkSelect>
                    <FieldHint>Set to OSO (Only Solar) to stop mains from filling the battery overnight and starving daytime PV.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="04" reg="0xE01B" /> Battery → Utility Setpoint (V)
                    </span>
                    <input
                      type="number"
                      step={0.2}
                      value={settings.battToUtilityVolts}
                      onChange={(e) => update('battToUtilityVolts', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    />
                    <FieldHint>In SBU/SOL, switches to Mains when battery drops below this V (Range 20–26V; ~24.8V for 24V LiFePO4).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="05" reg="0xE022" /> Utility → Battery Setpoint (V)
                    </span>
                    <input
                      type="number"
                      step={0.2}
                      value={settings.utilityToBattVolts}
                      onChange={(e) => update('utilityToBattVolts', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    />
                    <FieldHint>Switches BACK from Mains to Battery above this V (Factory 28.8V traps LiFePO4 on mains! Use ~26.8V).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="34" reg="0xE037" /> Hybrid Output Function
                    </span>
                    <DarkSelect
                      value={settings.hybridOutputMode}
                      onChange={(e) => update('hybridOutputMode', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={0}>0 — DIS (Disabled, Default)</option>
                      <option value={1}>1 — Lod (UTI Hybrid: PV charges batt + feeds load, no export)</option>
                    </DarkSelect>
                    <FieldHint>In UTI mode, Lod lets excess PV assist the AC load after battery charging without grid feed-in.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="MB" reg="0xE039" /> PV Output Priority (SRNE v1.90+)
                    </span>
                    <DarkSelect
                      value={settings.pvOutputPriority}
                      onChange={(e) => update('pvOutputPriority', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={0}>0 — Charging Priority (Battery first, then load)</option>
                      <option value={1}>1 — Load Priority (AC load first, surplus to battery)</option>
                    </DarkSelect>
                    <FieldHint>Choose whether MPPT solar energy prioritizes battery charging or live AC loads first.</FieldHint>
                  </label>
                </div>
              </div>

              {/* Group 2: Charge Currents & AC Output */}
              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-sky-400 border-b border-slate-800 pb-1">
                  2. Charger Current Limits &amp; AC Output Configuration
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="07" reg="0xE20A" /> Max Total Charge (A)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={80}
                      step={5}
                      value={settings.maxChargeAmps}
                      onChange={(e) => update('maxChargeAmps', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    />
                    <FieldHint>Combined PV + AC max charge current (0–80A, default 60A).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="MB" reg="0xE001" /> Max PV-Only Charge (A)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={80}
                      step={5}
                      value={settings.maxPvChargeAmps}
                      onChange={(e) => update('maxPvChargeAmps', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    />
                    <FieldHint>Dedicated solar MPPT charge current cap (0–80A).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="28" reg="0xE205" /> Max AC Charger (A)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      step={5}
                      value={settings.maxAcChargeAmps}
                      onChange={(e) => update('maxAcChargeAmps', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    />
                    <FieldHint>Mains/utility battery charger current cap (0–40A on LVM3K).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="02" reg="0xE209" /> Output Frequency
                    </span>
                    <DarkSelect
                      value={settings.acOutputFreqHz}
                      onChange={(e) => update('acOutputFreqHz', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={50}>50.0 Hz</option>
                      <option value={60}>60.0 Hz (120V Default)</option>
                    </DarkSelect>
                    <FieldHint>Auto-adapts in bypass; sets off-grid frequency.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="03" reg="0xE20B" /> AC Input Range
                    </span>
                    <DarkSelect
                      value={settings.acInputRange}
                      onChange={(e) => update('acInputRange', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={0}>0 — APL (Wide Appliance, 90–140V)</option>
                      <option value={1}>1 — UPS (Tight UPS, fast transfer)</option>
                    </DarkSelect>
                    <FieldHint>UPS for sensitive electronics; APL for generators/weak grid.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="38" reg="0xE208" warn="Standby" /> AC Output Voltage
                    </span>
                    <DarkSelect
                      value={settings.acOutputVolts}
                      onChange={(e) => update('acOutputVolts', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={100}>100 Vac</option>
                      <option value={105}>105 Vac</option>
                      <option value={110}>110 Vac</option>
                      <option value={120}>120 Vac (Default)</option>
                    </DarkSelect>
                    <FieldHint>Only writable in Standby mode (unchecked by default on Apply).</FieldHint>
                  </label>
                </div>
              </div>

              {/* Group 3: Protection, ECO & Alarms */}
              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-amber-400 border-b border-slate-800 pb-1">
                  3. Power Saving, Auto-Restart, Alarms &amp; Transformer Switches
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.powerSavingMode} onChange={(e) => update('powerSavingMode', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="22" reg="0xE20C" /> Power Saving Mode</span>
                      <FieldHint>Turns off AC output when load &lt; 50W to reduce idle draw; auto-wakes above 50W.</FieldHint>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.overloadAutoRestart} onChange={(e) => update('overloadAutoRestart', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="23" reg="0xE20D" /> Restart When Overload</span>
                      <FieldHint>Auto-restarts 3 min after overload trip (stops after 5 cumulative trips).</FieldHint>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.overTempAutoRestart} onChange={(e) => update('overTempAutoRestart', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="24" reg="0xE20E" /> Restart When Over-Temp</span>
                      <FieldHint>Automatically resumes AC output after heatsink cools down.</FieldHint>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.buzzerEnabled} onChange={(e) => update('buzzerEnabled', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="25" reg="0xE210" /> Alarm Enable</span>
                      <FieldHint>Enable or mute the inverter audible warning/fault buzzer.</FieldHint>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.sourceLossAlarm} onChange={(e) => update('sourceLossAlarm', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="26" reg="0xE211" /> Source-Loss Beep</span>
                      <FieldHint>Beep whenever primary power source (Grid/PV) interrupts or changes.</FieldHint>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.overloadBypass} onChange={(e) => update('overloadBypass', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="27" reg="0xE212" /> Bypass Output When Overload</span>
                      <FieldHint>Transfer loads to Mains bypass if battery-mode inverter overloads.</FieldHint>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer sm:col-span-2">
                    <input type="checkbox" checked={settings.splitPhaseEnabled} onChange={(e) => update('splitPhaseEnabled', e.target.checked)} className="mt-0.5 accent-emerald-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="29" reg="0xE214" /> Split Phase Transformer Supply</span>
                      <FieldHint>Keep disabled (DIS) unless driving an external industrial-frequency split-phase transformer.</FieldHint>
                    </span>
                  </label>
                </div>
              </div>

              {/* Group 4: RS485 & BMS Communication */}
              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-purple-300 border-b border-slate-800 pb-1">
                  4. RS485-2 &amp; BMS Communications ([32]–[33])
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="32" reg="0xE215" /> RS485-2 Communication Mode
                    </span>
                    <DarkSelect
                      value={settings.rs485CommMode}
                      onChange={(e) => update('rs485CommMode', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      <option value={0}>0 — SLA (PC / ESP32 / Telemetry Host, Default)</option>
                      <option value={1}>1 — BMS (RS485-2 Lithium BMS Closed-Loop)</option>
                      <option value={2}>2 — CAN-BMS (CAN Port Lithium BMS, newer FW)</option>
                    </DarkSelect>
                    <FieldHint>Keep SLA when polling over RS485-2; use BMS when a lithium BMS cable is connected.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="33" reg="0xE21B" warn="BMS" /> Battery BMS Protocol
                    </span>
                    <DarkSelect
                      value={settings.bmsProtocol}
                      onChange={(e) => update('bmsProtocol', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      {BMS_PROTOCOL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </DarkSelect>
                    <FieldHint>Active only when [32]=BMS. Match your lithium battery BMS brand.</FieldHint>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <span className="text-[10px] text-slate-500">Uses verified SRNE Modbus 0x06 register map. You can pick exact registers in the review step.</span>
                <button
                  onClick={() => requestInverterWrite('inverter')}
                  disabled={pushingInverter || !writesUnlocked}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${pushingInverter ? 'animate-spin' : ''}`} />
                  {pushingInverter ? 'Queueing...' : writesUnlocked ? 'Review & Apply Inverter Settings' : 'Locked (Read-Only)'}
                </button>
              </div>
            </section>
          )}

          {tab === 'battery' && (
            <section className="space-y-5">
              {/* Group 1: Chemistry & Charging Voltages */}
              <div className="space-y-3">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-amber-400 border-b border-slate-800 pb-1">
                  1. Battery Type &amp; Charging Voltages ([08]–[11], [37], [57])
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block sm:col-span-2">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">
                      <SettingTag no="08" reg="0xE004" /> Battery Type (Inverter Profile)
                    </span>
                    <DarkSelect
                      value={settings.batteryTypeCode}
                      onChange={(e) => update('batteryTypeCode', Number(e.target.value))}
                      className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                    >
                      {BATTERY_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </DarkSelect>
                    <FieldHint>Select USE (0) for full control of Float [11] and custom cutoffs, or LF08 (8) for 8S 24V LiFePO4 preset.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="09" reg="0xE008" /> Boost / Bulk Charge Voltage (V)</span>
                    <input type="number" step={0.2} value={settings.boostChargeVolts} onChange={(e) => update('boostChargeVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Constant-voltage absorption target (24.0–29.2V; 28.4V recommended for 24V LiFePO4).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="10" reg="0xE012" /> Boost Charge Time (min)</span>
                    <input type="number" min={5} max={900} step={5} value={settings.boostMinutes} onChange={(e) => update('boostMinutes', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Max absorption duration at boost voltage [09] (5–900 min, default 120 min).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="11" reg="0xE009" /> Floating Charge Voltage (V)</span>
                    <input type="number" step={0.2} value={settings.floatChargeVolts} onChange={(e) => update('floatChargeVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Float voltage after boost finishes (valid in USE mode; ~27.0–27.2V for 24V LiFePO4).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="37" reg="0xE00A" /> Fully Charged Recovery Point (V)</span>
                    <input type="number" step={0.2} value={settings.boostReconnectVolts} onChange={(e) => update('boostReconnectVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>After full charge, voltage must drop below [37] to start a new bulk charge cycle (~26.6–26.8V for LiFePO4).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="57" reg="0xE01C" /> Stop Charging Current (A)</span>
                    <input type="number" min={0} max={10} step={0.5} value={settings.stopChargingAmps} onChange={(e) => update('stopChargingAmps', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Lithium tail-current cutoff during CV charge (0–10A, default 2.0A).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="MB" reg="0xE006" /> Charging Limit Voltage (V)</span>
                    <input type="number" step={0.1} value={settings.chargingLimitVolts} onChange={(e) => update('chargingLimitVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Upper over-charging protection ceiling (must be ≥ [09] Boost Voltage).</FieldHint>
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="MB" reg="0xE005" /> Over-Voltage Disconnect (V)</span>
                    <input type="number" step={0.1} value={settings.overVoltageDisconnect} onChange={(e) => update('overVoltageDisconnect', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Hard high-voltage shutdown threshold (30.0V default for 24V SLD/GEL/LF08).</FieldHint>
                  </label>
                </div>
              </div>

              {/* Group 2: Low-Voltage Cutoff, Delay & Recovery */}
              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-rose-400 border-b border-slate-800 pb-1">
                  2. Under-Voltage Alarm, Over-Discharge Cutoff &amp; Temperature ([12]–[15], [35])
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="35" reg="0xE00B" /> Undervoltage Recovery (V)</span>
                    <input type="number" step={0.2} value={settings.lowVoltageReconnect} onChange={(e) => update('lowVoltageReconnect', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Recovery voltage after Fault 04 cutoff (default 26.0V / 27.2V LF08).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="14" reg="0xE00C" /> Under-Voltage Alarm (V)</span>
                    <input type="number" step={0.2} value={settings.underVoltageWarning} onChange={(e) => update('underVoltageWarning', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Fault 01 warning alarm without cutting output (recovers at +0.4V).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="12" reg="0xE00D" /> Over-Discharge Cutoff (V)</span>
                    <input type="number" step={0.2} value={settings.lowVoltageDisconnect} onChange={(e) => update('lowVoltageDisconnect', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Fault 04 delayed inverter shutdown point (20–24V; ~23.6–24.4V LiFePO4).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="13" reg="0xE010" /> Over-Discharge Delay (s)</span>
                    <input type="number" min={5} max={55} step={5} value={settings.overDischargeDelaySec} onChange={(e) => update('overDischargeDelaySec', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Seconds below [12] before AC output cuts off (5–55s).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="15" reg="0xE00E" /> Discharge Limit (V, Imm.)</span>
                    <input type="number" step={0.2} value={settings.dischargeLimitVolts} onChange={(e) => update('dischargeLimitVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Immediate zero-delay inverter shutoff floor (20–26V).</FieldHint>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">High °C (0xE015)</span>
                      <input type="number" min={30} max={80} value={settings.chargeHighTempC} onChange={(e) => update('chargeHighTempC', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    </label>
                    <label className="block">
                      <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1">Low °C (0xE016)</span>
                      <input type="number" min={-40} max={20} value={settings.chargeLowTempC} onChange={(e) => update('chargeLowTempC', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    </label>
                  </div>
                </div>
              </div>

              {/* Group 3: Lead-Acid Equalization ([16]–[21]) */}
              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-sky-400 border-b border-slate-800 pb-1">
                  3. Battery Equalization — Lead-Acid Only ([16]–[21])
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.equalizationEnabled} onChange={(e) => update('equalizationEnabled', e.target.checked)} className="mt-0.5 accent-amber-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="16" reg="0xE206" /> Equalization Enable</span>
                      <FieldHint>Keep OFF (DIS) for LiFePO4 / Lithium batteries!</FieldHint>
                    </span>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="17" reg="0xE007" /> Equalization Voltage (V)</span>
                    <input type="number" step={0.2} value={settings.equalizationVolts} onChange={(e) => update('equalizationVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>24.0–29.2V (FLd/SLd only).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="18" reg="0xE011" /> Equalized Time (min)</span>
                    <input type="number" min={0} max={900} step={5} value={settings.equalizationMinutes} onChange={(e) => update('equalizationMinutes', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>0 for LiFePO4; 5–900 min for lead-acid.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="19" reg="0xE023" /> Equalized Timeout (min)</span>
                    <input type="number" min={5} max={900} step={5} value={settings.equalizationTimeoutMin} onChange={(e) => update('equalizationTimeoutMin', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Equalization delay/timeout (5–900 min).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="20" reg="0xE013" /> Equalization Interval (d)</span>
                    <input type="number" min={0} max={30} value={settings.equalizationIntervalDays} onChange={(e) => update('equalizationIntervalDays', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Days between cycles (0–30 days).</FieldHint>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                    <input type="checkbox" checked={settings.equalizeImmediately} onChange={(e) => update('equalizeImmediately', e.target.checked)} className="mt-0.5 accent-amber-500" />
                    <span>
                      <span className="text-[10px] font-bold uppercase text-slate-200 block"><SettingTag no="21" reg="0xDF0D" warn="One-Shot" /> Equalize Immediately</span>
                      <FieldHint>Unchecked by default in Apply review. Lead-acid only.</FieldHint>
                    </span>
                  </label>
                </div>
              </div>

              {/* Group 4: BMS Closed-Loop SOC Thresholds ([58]–[62]) */}
              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-purple-300 border-b border-slate-800 pb-1">
                  4. BMS Closed-Loop SOC Thresholds ([58]–[62] · Active when [32]=BMS)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="58" reg="0xE01E" /> Alarm SOC %</span>
                    <input type="number" min={0} max={100} value={settings.dischargeAlarmSoc} onChange={(e) => update('dischargeAlarmSoc', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Default 15%.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="59" reg="0xE00F" /> Cutoff Dischg %</span>
                    <input type="number" min={0} max={100} value={settings.cutoffDischargeSoc} onChange={(e) => update('cutoffDischargeSoc', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Default 5%.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="60" reg="0xE01D" /> Cutoff Chg %</span>
                    <input type="number" min={0} max={100} value={settings.cutoffChargeSoc} onChange={(e) => update('cutoffChargeSoc', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Default 100%.</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="61" reg="0xE01F" /> → Mains SOC %</span>
                    <input type="number" min={0} max={100} value={settings.switchToMainsSoc} onChange={(e) => update('switchToMainsSoc', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Default 10% (SBU).</FieldHint>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-200 font-bold block mb-1"><SettingTag no="62" reg="0xE020" /> → Inv SOC %</span>
                    <input type="number" min={1} max={100} value={settings.switchToInverterSoc} onChange={(e) => update('switchToInverterSoc', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2 py-1.5 text-slate-200 font-mono" />
                    <FieldHint>Default 100% (try 80%).</FieldHint>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <span className="text-[10px] text-slate-500">Voltages auto-scale (12V-normalized × 0.1V) for your {settings.batteryNominalVolts}V bank before writing via Modbus 0x06.</span>
                <button
                  onClick={() => requestInverterWrite('battery')}
                  disabled={pushingInverter || !writesUnlocked}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${pushingInverter ? 'animate-spin' : ''}`} />
                  {pushingInverter ? 'Queueing...' : writesUnlocked ? 'Review & Apply Battery Settings' : 'Locked (Read-Only)'}
                </button>
              </div>
            </section>
          )}

          {tab === 'manual' && (
            <section className="space-y-5 font-mono text-[10px]">
              {/* Solar Troubleshooting Summary Card */}
              <div className="p-3.5 bg-yellow-500/5 border border-yellow-500/30 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-yellow-300 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5" />
                    Why Solar Gets Ignored (PowMr POW-LVM3K-24V-H Key Interactions)
                  </span>
                  <button
                    type="button"
                    onClick={() => setTab('inverter')}
                    className="px-2.5 py-1 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 font-bold uppercase cursor-pointer"
                  >
                    Open Solar Presets →
                  </button>
                </div>
                <ul className="space-y-1 text-slate-300 list-disc pl-4 leading-relaxed">
                  <li><strong className="text-white">[01] Output Priority (0xE204):</strong> Factory default is <code className="text-amber-300">UTI</code> (Mains bypass 24/7). Switch to <code className="text-emerald-300">SBU</code> (or <code className="text-emerald-300">SOL</code>) so the inverter runs loads from solar &amp; battery.</li>
                  <li><strong className="text-white">[06] Charger Priority (0xE20F):</strong> Factory default <code className="text-amber-300">SNU</code> (and <code className="text-amber-300">CSO</code> at night) lets Mains top the battery to 100% before sunrise, leaving nowhere for daytime solar to go. Set <code className="text-emerald-300">OSO</code> (Only Solar) to disable AC battery charging completely.</li>
                  <li><strong className="text-white">[05] Utility → Battery Setpoint (0xE022):</strong> Factory default is <code className="text-rose-300">28.8V</code> — higher than typical 24V LiFePO4 resting/float voltages (26.8–27.2V), trapping the inverter in Mains Bypass permanently! Lower <code className="text-emerald-300">[05]</code> to ~26.8V–27.2V and set <code className="text-emerald-300">[04]</code> to ~24.8V.</li>
                  <li><strong className="text-white">Firmware Voltage Interlock Order:</strong> <code className="text-sky-300">[15] &lt; [12] &lt; [04] &lt; [14] ≤ [35] ≤ [37] &lt; [05] ≤ [11] ≤ [09] ≤ [17] ≤ 0xE006 ≤ 0xE005</code>.</li>
                </ul>
              </div>

              {/* Filter & Search Bar */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={manualSearch}
                    onChange={(e) => setManualSearch(e.target.value)}
                    placeholder="Filter by setting # (e.g. 04, 06, 34, 37), register (0xE20F), or option (SBU, OSO, Lod)..."
                    className="w-full bg-[#151821] border border-slate-700 pl-8 pr-2.5 py-1.5 text-slate-200 font-mono text-[10px]"
                  />
                </div>
                <DarkSelect
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value as 'all' | ParameterCategory)}
                  className="bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono text-[10px]"
                >
                  <option value="all">All Categories ({POWMR_MANUAL_SETTINGS.length})</option>
                  <option value="switching">Switching &amp; Priority</option>
                  <option value="charging">Charging Modes &amp; Amps</option>
                  <option value="ac_output">AC Output &amp; Input</option>
                  <option value="battery_voltage">Battery Type &amp; Voltages</option>
                  <option value="equalization">Equalization ([16]–[21])</option>
                  <option value="protection">Protection &amp; Alarms</option>
                  <option value="bms_comm">RS485 &amp; BMS SOC</option>
                  <option value="system">LCD / System</option>
                </DarkSelect>
              </div>

              {/* Table 1: Setting Parameter Table [00]–[62] */}
              <div className="space-y-2">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-purple-300">
                  Table 1 — Official POW-LVM3K-24V-H Setting Parameter Table (Manual pp. 23–31) + SRNE Modbus Registers
                </h3>
                <div className="overflow-x-auto border border-slate-800">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151821] border-b border-slate-800 text-slate-400 uppercase text-[9px]">
                        <th className="py-2 px-2.5 w-14">No.</th>
                        <th className="py-2 px-2.5 w-44">Parameter &amp; Register</th>
                        <th className="py-2 px-2.5 w-32">Default / Range</th>
                        <th className="py-2 px-2.5">Selectable Options &amp; Manual Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {POWMR_MANUAL_SETTINGS.filter((item) => {
                        if (manualCategory !== 'all' && item.category !== manualCategory) return false;
                        const q = manualSearch.trim().toLowerCase();
                        if (!q) return true;
                        const regHex = item.register !== undefined ? `0x${item.register.toString(16)}` : '';
                        return (
                          item.settingNo.toLowerCase().includes(q) ||
                          item.name.toLowerCase().includes(q) ||
                          regHex.toLowerCase().includes(q) ||
                          item.manualDefault.toLowerCase().includes(q) ||
                          item.rangeSummary.toLowerCase().includes(q) ||
                          (item.notes || '').toLowerCase().includes(q) ||
                          item.options.some(
                            (o) =>
                              o.code.toLowerCase().includes(q) ||
                              o.label.toLowerCase().includes(q) ||
                              o.description.toLowerCase().includes(q)
                          )
                        );
                      }).map((item) => (
                        <tr key={`${item.settingNo}-${item.name}`} className="border-b border-slate-800/70 align-top hover:bg-[#131722]">
                          <td className="py-2 px-2.5">
                            <span className="px-1.5 py-0.5 bg-yellow-500/15 border border-yellow-500/40 text-yellow-300 font-bold">
                              [{item.settingNo}]
                            </span>
                          </td>
                          <td className="py-2 px-2.5">
                            <div className="text-white font-bold leading-snug">{item.name}</div>
                            {item.register !== undefined ? (
                              <div className="text-[9px] text-sky-400 mt-0.5">
                                0x{item.register.toString(16).toUpperCase().padStart(4, '0')}
                                {item.scaleNote ? <span className="text-slate-500"> · {item.scaleNote}</span> : null}
                              </div>
                            ) : (
                              <div className="text-[9px] text-slate-500 mt-0.5">LCD panel only</div>
                            )}
                            <div className="flex flex-wrap gap-1 mt-1">
                              {item.standbyOnly && <span className="px-1 bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[8px] uppercase">Standby Only</span>}
                              {item.oneShotAction && <span className="px-1 bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[8px] uppercase">One-Shot</span>}
                              {item.bmsOnly && <span className="px-1 bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[8px] uppercase">BMS Active</span>}
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-slate-300">
                            <div className="text-emerald-300 font-bold">{item.manualDefault}</div>
                            <div className="text-[9px] text-slate-400 mt-0.5">{item.rangeSummary}</div>
                          </td>
                          <td className="py-2 px-2.5 space-y-1">
                            {item.options.map((opt) => (
                              <div key={opt.code} className="leading-snug">
                                <span className="text-yellow-300 font-bold">{opt.code}</span>
                                {opt.modbusValue !== undefined && <span className="text-slate-500"> (={opt.modbusValue})</span>}
                                {opt.isDefault && <span className="ml-1 px-1 bg-emerald-500/15 text-emerald-300 text-[8px] uppercase">default</span>}
                                <span className="text-slate-300"> — {opt.description}</span>
                              </div>
                            ))}
                            {item.notes && <div className="text-[9px] text-amber-300/90 pt-0.5">Note: {item.notes}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Table 2: Lead-Acid Battery Type Parameters (Manual p. 32) */}
              <div className="space-y-2">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-amber-300">
                  Table 2 — Lead-Acid Battery Type Parameters (Manual p. 32, 24V Model)
                </h3>
                <div className="overflow-x-auto border border-slate-800">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151821] border-b border-slate-800 text-slate-400 uppercase text-[9px]">
                        <th className="py-2 px-2.5">Parameter</th>
                        <th className="py-2 px-2.5">Setting / Reg</th>
                        {LEAD_ACID_BATTERY_TABLE_COLUMNS.map((col) => (
                          <th key={col} className="py-2 px-2.5">{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {LEAD_ACID_BATTERY_TABLE.map((row) => (
                        <tr key={row.parameter} className="border-b border-slate-800/60 hover:bg-[#131722]">
                          <td className="py-1.5 px-2.5 text-slate-200 font-bold">{row.parameter}</td>
                          <td className="py-1.5 px-2.5 text-sky-400">{row.settingRef || '—'}</td>
                          {LEAD_ACID_BATTERY_TABLE_COLUMNS.map((col) => (
                            <td key={col} className="py-1.5 px-2.5 text-slate-300">{row.values[col]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Table 3: Lithium Battery Type Parameters (Manual p. 33) */}
              <div className="space-y-2">
                <h3 className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">
                  Table 3 — Lithium Battery Type Parameters (Manual p. 33, 24V Model)
                </h3>
                <div className="overflow-x-auto border border-slate-800">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151821] border-b border-slate-800 text-slate-400 uppercase text-[9px]">
                        <th className="py-2 px-2.5">Parameter</th>
                        <th className="py-2 px-2.5">Setting / Reg</th>
                        {LITHIUM_BATTERY_TABLE_COLUMNS.map((col) => (
                          <th key={col} className="py-2 px-2.5">{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {LITHIUM_BATTERY_TABLE.map((row) => (
                        <tr key={row.parameter} className="border-b border-slate-800/60 hover:bg-[#131722]">
                          <td className="py-1.5 px-2.5 text-slate-200 font-bold">{row.parameter}</td>
                          <td className="py-1.5 px-2.5 text-sky-400">{row.settingRef || '—'}</td>
                          {LITHIUM_BATTERY_TABLE_COLUMNS.map((col) => (
                            <td key={col} className={`py-1.5 px-2.5 ${col.includes('LF08') ? 'text-emerald-300 font-bold bg-emerald-500/5' : 'text-slate-300'}`}>
                              {row.values[col]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {(tab === 'inverter' || tab === 'battery') && (
            <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-3.5 py-2.5 border text-[10px] font-mono ${
              writesUnlocked
                ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
                : 'bg-[#151821] border-slate-800 text-slate-400'
            }`}>
              <div className="flex items-start gap-2">
                {writesUnlocked ? <Unlock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" /> : <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />}
                <span>
                  <strong className="uppercase">{writesUnlocked ? 'Hardware Writes Unlocked' : 'Read-Only Safety Lock Active'}:</strong>{' '}
                  Modbus 0x06 writes modify live inverter &amp; battery settings. Provided AS-IS — verify all values against your inverter and battery manufacturer specs.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setWritesUnlocked((prev) => !prev);
                  setPendingConfirm(null);
                }}
                className={`px-3 py-1.5 font-bold uppercase tracking-wider shrink-0 border cursor-pointer ${
                  writesUnlocked
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-amber-500/20 border-amber-500/50 text-amber-300 hover:bg-amber-500/30'
                }`}
              >
                {writesUnlocked ? 'Re-Lock' : 'Unlock Writes'}
              </button>
            </div>
          )}

          {pendingConfirm && (
            <div className="bg-[#151821] border border-amber-500/50 p-4 space-y-3 font-mono">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Confirm Modbus 0x06 Hardware Write ({pendingConfirm.selectedAddrs.length} / {pendingConfirm.writes.length} registers selected)
                </span>
                <div className="flex items-center gap-2 text-[9px]">
                  <button
                    type="button"
                    onClick={() => setPendingConfirm((p) => p ? { ...p, selectedAddrs: defaultSelectedAddrs(p.writes) } : p)}
                    className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-sky-300 uppercase cursor-pointer"
                  >
                    Safe Defaults
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConfirm((p) => p ? { ...p, selectedAddrs: p.writes.map((w) => w.addr) } : p)}
                    className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-200 uppercase cursor-pointer"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConfirm((p) => p ? { ...p, selectedAddrs: [] } : p)}
                    className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-400 uppercase cursor-pointer"
                  >
                    Clear
                  </button>
                  <button onClick={() => setPendingConfirm(null)} className="text-slate-400 hover:text-white uppercase cursor-pointer">Cancel</button>
                </div>
              </div>
              <div className="max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                {pendingConfirm.writes.map((w) => {
                  const checked = pendingConfirm.selectedAddrs.includes(w.addr);
                  return (
                    <label
                      key={w.addr}
                      className={`flex items-center justify-between gap-2 px-2 py-1 border cursor-pointer ${
                        checked ? 'bg-[#0e1015] border-emerald-500/40' : 'bg-[#0b0d12] border-slate-800/70 opacity-60'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleConfirmAddr(w.addr)}
                          className="accent-emerald-500 shrink-0"
                        />
                        <span className="text-yellow-300 font-bold shrink-0">[{w.settingNo}]</span>
                        <span className="text-slate-500 shrink-0">0x{w.addr.toString(16).toUpperCase().padStart(4, '0')}</span>
                        <span className="text-slate-300 truncate">{w.label}</span>
                      </span>
                      <span className="text-white font-bold shrink-0">{w.display}</span>
                    </label>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setPendingConfirm(null)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={pushInverterSettings}
                  disabled={pendingConfirm.selectedAddrs.length === 0}
                  className="px-4 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-bold uppercase cursor-pointer disabled:opacity-40"
                >
                  Confirm &amp; Queue {pendingConfirm.selectedAddrs.length} Writes
                </button>
              </div>
            </div>
          )}

          {status && (
            <div
              className={`flex items-center gap-2 px-3 py-2 border text-[11px] font-mono ${
                status.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {status.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
              <span>{status.msg}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
