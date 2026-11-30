import React, { useEffect, useState } from 'react';
import { X, Settings, Battery, Clock, Sliders, ShieldAlert, CheckCircle2, AlertTriangle, RefreshCw, Wifi, Usb, Radio, Lock, Unlock } from 'lucide-react';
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

export interface SystemSettings {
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
  // Inverter & AC Output (0xE200-0xE20F & 0xE001)
  outputSourcePriority: number;  // 0xE204
  chargerSourcePriority: number; // 0xE20F
  maxChargeAmps: number;         // 0xE001 (x0.1A)
  maxPvChargeAmps: number;       // 0xE20A (x0.1A)
  maxAcChargeAmps: number;       // 0xE205 (x0.1A)
  acInputRange: number;          // 0xE206: 0=APL, 1=UPS
  acOutputVolts: number;         // 0xE208 (x0.1V)
  acOutputFreqHz: number;        // 0xE209 (x0.01Hz)
  overloadAutoRestart: boolean;  // 0xE20B
  overTempAutoRestart: boolean;  // 0xE20C
  buzzerEnabled: boolean;        // 0xE20D
  overloadBypass: boolean;       // 0xE20E
  // Battery Voltage & Protection (0xE005-0xE018, displayed as 24V bank volts)
  overVoltageDisconnect: number; // 0xE005
  chargingLimitVolts: number;    // 0xE006
  boostChargeVolts: number;      // 0xE009
  floatChargeVolts: number;      // 0xE00A
  boostReconnectVolts: number;   // 0xE00B
  lowVoltageReconnect: number;   // 0xE00C
  underVoltageWarning: number;   // 0xE00D
  lowVoltageDisconnect: number;  // 0xE00E
  equalizationMinutes: number;   // 0xE010
  boostMinutes: number;          // 0xE011
  chargeHighTempC: number;       // 0xE015
  chargeLowTempC: number;        // 0xE016 (signed 16-bit)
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
  outputSourcePriority: 2,
  chargerSourcePriority: 2,
  maxChargeAmps: 80,
  maxPvChargeAmps: 60,
  maxAcChargeAmps: 40,
  acInputRange: 1,
  acOutputVolts: 120,
  acOutputFreqHz: 60,
  overloadAutoRestart: true,
  overTempAutoRestart: true,
  buzzerEnabled: true,
  overloadBypass: true,
  overVoltageDisconnect: 30.0,
  chargingLimitVolts: 28.8,
  boostChargeVolts: 27.0,
  floatChargeVolts: 25.6,
  boostReconnectVolts: 25.6,
  lowVoltageReconnect: 23.0,
  underVoltageWarning: 22.0,
  lowVoltageDisconnect: 21.8,
  equalizationMinutes: 15,
  boostMinutes: 120,
  chargeHighTempC: 60,
  chargeLowTempC: -30,
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  apiToken?: string;
  initialTab?: 'connection' | 'system' | 'inverter' | 'battery';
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
  const [tab, setTab] = useState<'connection' | 'system' | 'inverter' | 'battery'>(initialTab);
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
    writes: Array<{ addr: number; value: number; label: string; display: string }>;
  } | null>(null);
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

  const to12vReg = (bankVolts: number) => {
    const mult = settings.batteryNominalVolts === 48 ? 4 : settings.batteryNominalVolts === 24 ? 2 : 1;
    return Math.round((bankVolts / mult) * 10);
  };

  const toSigned16 = (val: number) => (val < 0 ? (0x10000 + Math.round(val)) & 0xffff : Math.round(val) & 0xffff);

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

  const validateBatterySettings = (): string | null => {
    const mult = settings.batteryNominalVolts === 48 ? 4 : settings.batteryNominalVolts === 24 ? 2 : 1;
    const minV = 9 * mult;
    const maxV = 16.5 * mult;
    const voltages = [
      ['Low-Voltage Cutoff', settings.lowVoltageDisconnect],
      ['Under-Voltage Warning', settings.underVoltageWarning],
      ['Low-Voltage Reconnect', settings.lowVoltageReconnect],
      ['Float Charge', settings.floatChargeVolts],
      ['Boost / Bulk', settings.boostChargeVolts],
      ['Charging Limit', settings.chargingLimitVolts],
      ['Over-Voltage Disconnect', settings.overVoltageDisconnect],
    ] as const;

    for (const [name, v] of voltages) {
      if (!Number.isFinite(v) || v < minV || v > maxV) {
        return `${name} (${v}V) is outside safe bounds (${minV.toFixed(1)}V–${maxV.toFixed(1)}V) for a ${settings.batteryNominalVolts}V bank.`;
      }
    }
    if (settings.lowVoltageDisconnect >= settings.lowVoltageReconnect) {
      return `Low-Voltage Cutoff (${settings.lowVoltageDisconnect}V) must be below Low-Voltage Reconnect (${settings.lowVoltageReconnect}V).`;
    }
    if (settings.floatChargeVolts > settings.boostChargeVolts) {
      return `Float Charge (${settings.floatChargeVolts}V) cannot exceed Boost/Bulk (${settings.boostChargeVolts}V).`;
    }
    if (settings.boostChargeVolts > settings.chargingLimitVolts) {
      return `Boost/Bulk (${settings.boostChargeVolts}V) cannot exceed Charging Limit (${settings.chargingLimitVolts}V).`;
    }
    if (settings.chargingLimitVolts > settings.overVoltageDisconnect) {
      return `Charging Limit (${settings.chargingLimitVolts}V) cannot exceed Over-Voltage Disconnect (${settings.overVoltageDisconnect}V).`;
    }
    return null;
  };

  const buildWrites = (scope: 'inverter' | 'battery') =>
    scope === 'inverter'
      ? [
          { addr: 0xe204, value: settings.outputSourcePriority, label: 'Output Source Priority', display: `${settings.outputSourcePriority}` },
          { addr: 0xe20f, value: settings.chargerSourcePriority, label: 'Charger Source Priority', display: `${settings.chargerSourcePriority}` },
          { addr: 0xe001, value: Math.round(settings.maxChargeAmps * 10), label: 'Max Total Charge Current', display: `${settings.maxChargeAmps} A` },
          { addr: 0xe20a, value: Math.round(settings.maxPvChargeAmps * 10), label: 'Max PV Charge Current', display: `${settings.maxPvChargeAmps} A` },
          { addr: 0xe205, value: Math.round(settings.maxAcChargeAmps * 10), label: 'Max AC Charge Current', display: `${settings.maxAcChargeAmps} A` },
          { addr: 0xe206, value: settings.acInputRange, label: 'AC Input Voltage Range', display: settings.acInputRange === 1 ? 'UPS' : 'APL' },
          { addr: 0xe208, value: Math.round(settings.acOutputVolts * 10), label: 'AC Output Voltage', display: `${settings.acOutputVolts} V` },
          { addr: 0xe209, value: Math.round(settings.acOutputFreqHz * 100), label: 'AC Output Frequency', display: `${settings.acOutputFreqHz} Hz` },
          { addr: 0xe20b, value: settings.overloadAutoRestart ? 1 : 0, label: 'Overload Auto-Restart', display: settings.overloadAutoRestart ? 'ON' : 'OFF' },
          { addr: 0xe20c, value: settings.overTempAutoRestart ? 1 : 0, label: 'Over-Temp Auto-Restart', display: settings.overTempAutoRestart ? 'ON' : 'OFF' },
          { addr: 0xe20d, value: settings.buzzerEnabled ? 1 : 0, label: 'Buzzer / Alarm', display: settings.buzzerEnabled ? 'ON' : 'OFF' },
          { addr: 0xe20e, value: settings.overloadBypass ? 1 : 0, label: 'Overload Bypass', display: settings.overloadBypass ? 'ON' : 'OFF' },
        ]
      : [
          { addr: 0xe002, value: Math.round(settings.batteryCapacityAh), label: 'Battery Capacity (Ah)', display: `${settings.batteryCapacityAh} Ah` },
          { addr: 0xe005, value: to12vReg(settings.overVoltageDisconnect), label: 'Over-Voltage Disconnect', display: `${settings.overVoltageDisconnect} V` },
          { addr: 0xe006, value: to12vReg(settings.chargingLimitVolts), label: 'Charging Limit Voltage', display: `${settings.chargingLimitVolts} V` },
          { addr: 0xe009, value: to12vReg(settings.boostChargeVolts), label: 'Boost / Bulk Voltage', display: `${settings.boostChargeVolts} V` },
          { addr: 0xe00a, value: to12vReg(settings.floatChargeVolts), label: 'Float Charge Voltage', display: `${settings.floatChargeVolts} V` },
          { addr: 0xe00b, value: to12vReg(settings.boostReconnectVolts), label: 'Boost Reconnect Voltage', display: `${settings.boostReconnectVolts} V` },
          { addr: 0xe00c, value: to12vReg(settings.lowVoltageReconnect), label: 'Low-Voltage Reconnect', display: `${settings.lowVoltageReconnect} V` },
          { addr: 0xe00d, value: to12vReg(settings.underVoltageWarning), label: 'Under-Voltage Warning', display: `${settings.underVoltageWarning} V` },
          { addr: 0xe00e, value: to12vReg(settings.lowVoltageDisconnect), label: 'Low-Voltage Cutoff', display: `${settings.lowVoltageDisconnect} V` },
          { addr: 0xe010, value: Math.round(settings.equalizationMinutes), label: 'Equalization Duration', display: `${settings.equalizationMinutes} min` },
          { addr: 0xe011, value: Math.round(settings.boostMinutes), label: 'Boost Duration', display: `${settings.boostMinutes} min` },
          { addr: 0xe015, value: toSigned16(settings.chargeHighTempC), label: 'Charge High-Temp Limit', display: `${settings.chargeHighTempC} °C` },
          { addr: 0xe016, value: toSigned16(settings.chargeLowTempC), label: 'Charge Low-Temp Limit', display: `${settings.chargeLowTempC} °C` },
        ];

  const requestInverterWrite = (scope: 'inverter' | 'battery') => {
    setStatus(null);
    if (!writesUnlocked) {
      setStatus({ type: 'err', msg: 'Hardware writes are locked (Read-Only Mode). Unlock writes above first.' });
      return;
    }
    if (scope === 'battery') {
      const err = validateBatterySettings();
      if (err) {
        setStatus({ type: 'err', msg: `Validation blocked write: ${err}` });
        return;
      }
    }
    setPendingConfirm({ scope, writes: buildWrites(scope) });
  };

  const pushInverterSettings = async (scope: 'inverter' | 'battery') => {
    setPushingInverter(true);
    setPendingConfirm(null);
    setStatus(null);
    try {
      const writes = buildWrites(scope).map(({ addr, value, label }) => ({ addr, value, label }));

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
        msg: `Queued ${writes.length} Modbus register writes for the USB bridge (60s TTL). They will apply on the next poll (~3s).`,
      });
    } catch (err: any) {
      setStatus({ type: 'err', msg: `Failed to queue inverter writes: ${err?.message || 'error'}` });
    } finally {
      setPushingInverter(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="bg-[#0e1015] border border-slate-800 w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Settings className="w-4 h-4 text-yellow-500" />
            <h2 className="text-xs font-bold uppercase tracking-widest text-white">System &amp; Inverter Settings</h2>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap border-b border-slate-800 bg-[#12151d] px-5 gap-2">
          <button
            onClick={() => setTab('connection')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 ${
              tab === 'connection' ? 'border-sky-400 text-sky-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" /> Connection
          </button>
          <button
            onClick={() => setTab('system')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 ${
              tab === 'system' ? 'border-yellow-500 text-yellow-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Battery className="w-3.5 h-3.5" /> System &amp; Array
          </button>
          <button
            onClick={() => setTab('inverter')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 ${
              tab === 'inverter' ? 'border-emerald-400 text-emerald-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" /> Inverter &amp; AC (0xE200)
          </button>
          <button
            onClick={() => setTab('battery')}
            className={`px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 ${
              tab === 'battery' ? 'border-amber-400 text-amber-400' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" /> Battery &amp; Protection (0xE000)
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
            <section className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Output Source Priority (0xE204)</span>
                  <DarkSelect
                    value={settings.outputSourcePriority}
                    onChange={(e) => update('outputSourcePriority', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={0}>0 — Solar First (SOL)</option>
                    <option value={1}>1 — Utility First (UTI)</option>
                    <option value={2}>2 — SBU (Solar → Battery → Utility)</option>
                  </DarkSelect>
                  <FieldHint>Decides which power source feeds your AC loads first.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Charger Source Priority (0xE20F)</span>
                  <DarkSelect
                    value={settings.chargerSourcePriority}
                    onChange={(e) => update('chargerSourcePriority', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={0}>0 — Solar First (CSO)</option>
                    <option value={1}>1 — Utility First</option>
                    <option value={2}>2 — Solar + Utility (SNU)</option>
                    <option value={3}>3 — Only Solar (OSO)</option>
                  </DarkSelect>
                  <FieldHint>Controls whether the battery charges from PV, grid AC, or both.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Max Total Charge Current (A, 0xE001)</span>
                  <input
                    type="number"
                    min={10}
                    max={80}
                    step={5}
                    value={settings.maxChargeAmps}
                    onChange={(e) => update('maxChargeAmps', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  />
                  <FieldHint>Combined PV + AC maximum charging current sent to the battery.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Max PV Charge Current (A, 0xE20A)</span>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    step={5}
                    value={settings.maxPvChargeAmps}
                    onChange={(e) => update('maxPvChargeAmps', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  />
                  <FieldHint>Maximum solar MPPT charging current limit.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Max AC Charge Current (A, 0xE205)</span>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={5}
                    value={settings.maxAcChargeAmps}
                    onChange={(e) => update('maxAcChargeAmps', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  />
                  <FieldHint>Maximum grid/utility battery charger current limit.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">AC Input Voltage Range (0xE206)</span>
                  <DarkSelect
                    value={settings.acInputRange}
                    onChange={(e) => update('acInputRange', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={0}>0 — APL (Wide Appliance Range)</option>
                    <option value={1}>1 — UPS (Tight Computer / UPS Range)</option>
                  </DarkSelect>
                  <FieldHint>UPS transfers faster for sensitive electronics; APL tolerates wider grid swings.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">AC Output Voltage (V, 0xE208)</span>
                  <DarkSelect
                    value={settings.acOutputVolts}
                    onChange={(e) => update('acOutputVolts', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={110}>110 V</option>
                    <option value={120}>120 V</option>
                  </DarkSelect>
                  <FieldHint>Nominal AC output voltage produced while inverting.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">AC Output Frequency (Hz, 0xE209)</span>
                  <DarkSelect
                    value={settings.acOutputFreqHz}
                    onChange={(e) => update('acOutputFreqHz', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={50}>50 Hz</option>
                    <option value={60}>60 Hz</option>
                  </DarkSelect>
                  <FieldHint>North American standard is 60 Hz.</FieldHint>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800/80">
                <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.overloadAutoRestart}
                    onChange={(e) => update('overloadAutoRestart', e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    <span className="text-[10px] font-bold uppercase text-slate-200 block">Overload Auto-Restart (0xE20B)</span>
                    <FieldHint>Automatically restart inverter output after an overload fault clears.</FieldHint>
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.overTempAutoRestart}
                    onChange={(e) => update('overTempAutoRestart', e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    <span className="text-[10px] font-bold uppercase text-slate-200 block">Over-Temp Auto-Restart (0xE20C)</span>
                    <FieldHint>Automatically resume operation after heatsink cools down.</FieldHint>
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.buzzerEnabled}
                    onChange={(e) => update('buzzerEnabled', e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    <span className="text-[10px] font-bold uppercase text-slate-200 block">Buzzer / Alarm (0xE20D)</span>
                    <FieldHint>Enable or mute the inverter's audible alarm beeper.</FieldHint>
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-2.5 bg-[#151821] border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.overloadBypass}
                    onChange={(e) => update('overloadBypass', e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    <span className="text-[10px] font-bold uppercase text-slate-200 block">Overload Bypass (0xE20E)</span>
                    <FieldHint>Automatically transfer loads to grid bypass if battery mode overloads.</FieldHint>
                  </span>
                </label>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[10px] text-slate-500">Writes 12 registers via Modbus 0x06 on the next USB bridge poll.</span>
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
            <section className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Over-Voltage Disconnect (V, 0xE005)</span>
                  <input type="number" step={0.1} value={settings.overVoltageDisconnect} onChange={(e) => update('overVoltageDisconnect', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>High-voltage shutdown threshold to protect the battery &amp; inverter.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Charging Limit Voltage (V, 0xE006)</span>
                  <input type="number" step={0.1} value={settings.chargingLimitVolts} onChange={(e) => update('chargingLimitVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Hard upper voltage ceiling allowed during charging.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Boost / Bulk Voltage (V, 0xE009)</span>
                  <input type="number" step={0.1} value={settings.boostChargeVolts} onChange={(e) => update('boostChargeVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Main absorption / bulk charge target voltage (e.g. 28.4V–28.8V for 24V LiFePO4).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Float Charge Voltage (V, 0xE00A)</span>
                  <input type="number" step={0.1} value={settings.floatChargeVolts} onChange={(e) => update('floatChargeVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Maintenance voltage held after bulk/absorption finishes (e.g. 27.0V–27.2V for LiFePO4).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Boost Reconnect Voltage (V, 0xE00B)</span>
                  <input type="number" step={0.1} value={settings.boostReconnectVolts} onChange={(e) => update('boostReconnectVolts', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Battery voltage below which a new bulk charge cycle begins.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Low-Voltage Reconnect (V, 0xE00C)</span>
                  <input type="number" step={0.1} value={settings.lowVoltageReconnect} onChange={(e) => update('lowVoltageReconnect', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Voltage where inverting resumes after a low-battery cutoff.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Under-Voltage Warning (V, 0xE00D)</span>
                  <input type="number" step={0.1} value={settings.underVoltageWarning} onChange={(e) => update('underVoltageWarning', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Triggers low-battery warning alarm.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Low-Voltage Cutoff (V, 0xE00E)</span>
                  <input type="number" step={0.1} value={settings.lowVoltageDisconnect} onChange={(e) => update('lowVoltageDisconnect', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Stops inverting to prevent over-discharging the battery bank.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Boost Duration (min, 0xE011)</span>
                  <input type="number" min={10} max={600} value={settings.boostMinutes} onChange={(e) => update('boostMinutes', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Duration of the absorption/boost charging stage.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Equalization Duration (min, 0xE010)</span>
                  <input type="number" min={0} max={600} value={settings.equalizationMinutes} onChange={(e) => update('equalizationMinutes', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Set to 0 to disable equalization (recommended for LiFePO4).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Charge High-Temp Limit (°C, 0xE015)</span>
                  <input type="number" min={30} max={80} value={settings.chargeHighTempC} onChange={(e) => update('chargeHighTempC', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Stops charging if temperature exceeds this limit.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Charge Low-Temp Limit (°C, 0xE016)</span>
                  <input type="number" min={-40} max={20} value={settings.chargeLowTempC} onChange={(e) => update('chargeLowTempC', Number(e.target.value))} className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono" />
                  <FieldHint>Stops charging below this temperature (0 °C recommended for LiFePO4).</FieldHint>
                </label>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[10px] text-slate-500">Voltages auto-scale for your {settings.batteryNominalVolts}V bank before writing via Modbus 0x06.</span>
                <button
                  onClick={() => requestInverterWrite('battery')}
                  disabled={pushingInverter || !writesUnlocked}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${pushingInverter ? 'animate-spin' : ''}`} />
                  {pushingInverter ? 'Queueing...' : writesUnlocked ? 'Review & Apply Battery Protection' : 'Locked (Read-Only)'}
                </button>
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
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Confirm Modbus 0x06 Hardware Write ({pendingConfirm.writes.length} registers)
                </span>
                <button onClick={() => setPendingConfirm(null)} className="text-[10px] text-slate-400 hover:text-white uppercase">Cancel</button>
              </div>
              <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                {pendingConfirm.writes.map((w) => (
                  <div key={w.addr} className="flex justify-between bg-[#0e1015] border border-slate-800 px-2 py-1">
                    <span className="text-slate-400 truncate pr-2">0x{w.addr.toString(16).toUpperCase()} {w.label}</span>
                    <span className="text-white font-bold shrink-0">{w.display}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setPendingConfirm(null)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={() => pushInverterSettings(pendingConfirm.scope)}
                  className="px-4 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-bold uppercase cursor-pointer"
                >
                  Confirm &amp; Queue Writes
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
