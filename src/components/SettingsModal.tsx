import React, { useEffect, useState } from 'react';
import { X, Settings, Battery, Clock, Sliders, ShieldAlert, CheckCircle2, AlertTriangle, RefreshCw, Wifi, Usb, Radio } from 'lucide-react';

export interface SystemSettings {
  connectionMethod: 'esp32_wifi' | 'usb_bridge' | 'web_serial' | 'rs485' | 'manual';
  batteryType: 'LiFePO4' | 'AGM' | 'Gel' | 'Flooded' | 'User';
  batteryNominalVolts: number;
  batteryCapacityAh: number;
  maxSolarArrayWatts: number;
  utilityRate: number;
  dateTime: string;
  timezone: string;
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
  batteryType: 'LiFePO4',
  batteryNominalVolts: 24,
  batteryCapacityAh: 100,
  maxSolarArrayWatts: 2400,
  utilityRate: 0.16,
  dateTime: new Date().toISOString().slice(0, 16),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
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
  onSystemCapacityChange?: (watts: number) => void;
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
  onSystemCapacityChange,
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
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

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
    fetch('/api/settings', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.settings) {
          setSettings((prev) => ({ ...prev, ...data.settings }));
        }
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const update = <K extends keyof SystemSettings>(key: K, val: SystemSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: val }));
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
      if (onSystemCapacityChange) onSystemCapacityChange(settings.maxSolarArrayWatts);
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ settings }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({ type: 'ok', msg: 'System settings saved.' });
    } catch (err: any) {
      setStatus({ type: 'ok', msg: `Saved locally (server sync: ${err?.message || 'offline'}).` });
    } finally {
      setSaving(false);
    }
  };

  const pushInverterSettings = async (scope: 'inverter' | 'battery') => {
    setPushingInverter(true);
    setStatus(null);
    try {
      const writes =
        scope === 'inverter'
          ? [
              { addr: 0xe204, value: settings.outputSourcePriority, label: 'Output Source Priority' },
              { addr: 0xe20f, value: settings.chargerSourcePriority, label: 'Charger Source Priority' },
              { addr: 0xe001, value: Math.round(settings.maxChargeAmps * 10), label: 'Max Total Charge Current' },
              { addr: 0xe20a, value: Math.round(settings.maxPvChargeAmps * 10), label: 'Max PV Charge Current' },
              { addr: 0xe205, value: Math.round(settings.maxAcChargeAmps * 10), label: 'Max AC Charge Current' },
              { addr: 0xe206, value: settings.acInputRange, label: 'AC Input Voltage Range' },
              { addr: 0xe208, value: Math.round(settings.acOutputVolts * 10), label: 'AC Output Voltage' },
              { addr: 0xe209, value: Math.round(settings.acOutputFreqHz * 100), label: 'AC Output Frequency' },
              { addr: 0xe20b, value: settings.overloadAutoRestart ? 1 : 0, label: 'Overload Auto-Restart' },
              { addr: 0xe20c, value: settings.overTempAutoRestart ? 1 : 0, label: 'Over-Temp Auto-Restart' },
              { addr: 0xe20d, value: settings.buzzerEnabled ? 1 : 0, label: 'Buzzer / Alarm' },
              { addr: 0xe20e, value: settings.overloadBypass ? 1 : 0, label: 'Overload Bypass' },
            ]
          : [
              { addr: 0xe002, value: Math.round(settings.batteryCapacityAh), label: 'Battery Capacity (Ah)' },
              { addr: 0xe005, value: to12vReg(settings.overVoltageDisconnect), label: 'Over-Voltage Disconnect' },
              { addr: 0xe006, value: to12vReg(settings.chargingLimitVolts), label: 'Charging Limit Voltage' },
              { addr: 0xe009, value: to12vReg(settings.boostChargeVolts), label: 'Boost / Bulk Voltage' },
              { addr: 0xe00a, value: to12vReg(settings.floatChargeVolts), label: 'Float Charge Voltage' },
              { addr: 0xe00b, value: to12vReg(settings.boostReconnectVolts), label: 'Boost Reconnect Voltage' },
              { addr: 0xe00c, value: to12vReg(settings.lowVoltageReconnect), label: 'Low-Voltage Reconnect' },
              { addr: 0xe00d, value: to12vReg(settings.underVoltageWarning), label: 'Under-Voltage Warning' },
              { addr: 0xe00e, value: to12vReg(settings.lowVoltageDisconnect), label: 'Low-Voltage Cutoff' },
              { addr: 0xe010, value: Math.round(settings.equalizationMinutes), label: 'Equalization Duration' },
              { addr: 0xe011, value: Math.round(settings.boostMinutes), label: 'Boost Duration' },
              { addr: 0xe015, value: toSigned16(settings.chargeHighTempC), label: 'Charge High-Temp Limit' },
              { addr: 0xe016, value: toSigned16(settings.chargeLowTempC), label: 'Charge Low-Temp Limit' },
            ];

      localStorage.setItem('sunny_system_settings', JSON.stringify(settings));
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ settings, inverterWrites: writes }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus({
        type: 'ok',
        msg: `Queued ${writes.length} Modbus register writes for the USB bridge. They will apply on the next poll (~3s).`,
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
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Active Connection Method</span>
                <select
                  value={settings.connectionMethod}
                  onChange={(e) => update('connectionMethod', e.target.value as SystemSettings['connectionMethod'])}
                  className="w-full bg-[#151821] border border-slate-700 px-2.5 py-2 text-slate-200 font-mono"
                >
                  <option value="esp32_wifi">ESP32-S3 Wi-Fi USB-OTG (Wireless — Recommended)</option>
                  <option value="usb_bridge">Direct USB Bridge (Local Python Service)</option>
                  <option value="web_serial">Browser Web Serial (Direct USB-B)</option>
                  <option value="rs485">RS485 / Modbus RTU Dongle</option>
                  <option value="manual">Manual Entry Only</option>
                </select>
                <FieldHint>Choose how telemetry is ingested into Sunny Side Up. Wireless ESP32-S3 POSTs directly to this server over Wi-Fi.</FieldHint>
              </label>

              <div className="p-3.5 bg-[#151821] border border-slate-800 space-y-1.5 font-mono text-[10px]">
                <div className="text-emerald-400 font-bold uppercase tracking-wider">Wireless Telemetry Endpoint Ready</div>
                <div className="text-slate-300">POST Endpoint: <span className="text-yellow-400">http://192.168.0.101:3100/api/logs</span></div>
                <div className="text-slate-400">ESP32-S3 Fallback AP: <span className="text-slate-200">SunnySideUp-ESP32</span> (http://192.168.4.1/)</div>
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
                  <select
                    value={settings.batteryType}
                    onChange={(e) => update('batteryType', e.target.value as SystemSettings['batteryType'])}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value="LiFePO4">LiFePO4 (Lithium Iron Phosphate)</option>
                    <option value="AGM">AGM (Sealed Lead Acid)</option>
                    <option value="Gel">Gel</option>
                    <option value="Flooded">Flooded Lead Acid</option>
                    <option value="User">User / Custom</option>
                  </select>
                  <FieldHint>Chemistry of your battery bank (used for dashboard health &amp; charge recommendations).</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Nominal Bank Voltage</span>
                  <select
                    value={settings.batteryNominalVolts}
                    onChange={(e) => update('batteryNominalVolts', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={12}>12V</option>
                    <option value={24}>24V</option>
                    <option value={48}>48V</option>
                  </select>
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
              </div>
              <div className="flex justify-end pt-2">
                <button
                  onClick={saveSystemSettings}
                  disabled={saving}
                  className="px-4 py-1.5 bg-yellow-500 hover:bg-yellow-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-50"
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
                  <select
                    value={settings.outputSourcePriority}
                    onChange={(e) => update('outputSourcePriority', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={0}>0 — Solar First (SOL)</option>
                    <option value={1}>1 — Utility First (UTI)</option>
                    <option value={2}>2 — SBU (Solar → Battery → Utility)</option>
                  </select>
                  <FieldHint>Decides which power source feeds your AC loads first.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Charger Source Priority (0xE20F)</span>
                  <select
                    value={settings.chargerSourcePriority}
                    onChange={(e) => update('chargerSourcePriority', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={0}>0 — Solar First (CSO)</option>
                    <option value={1}>1 — Utility First</option>
                    <option value={2}>2 — Solar + Utility (SNU)</option>
                    <option value={3}>3 — Only Solar (OSO)</option>
                  </select>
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
                  <select
                    value={settings.acInputRange}
                    onChange={(e) => update('acInputRange', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={0}>0 — APL (Wide Appliance Range)</option>
                    <option value={1}>1 — UPS (Tight Computer / UPS Range)</option>
                  </select>
                  <FieldHint>UPS transfers faster for sensitive electronics; APL tolerates wider grid swings.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">AC Output Voltage (V, 0xE208)</span>
                  <select
                    value={settings.acOutputVolts}
                    onChange={(e) => update('acOutputVolts', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={110}>110 V</option>
                    <option value={120}>120 V</option>
                  </select>
                  <FieldHint>Nominal AC output voltage produced while inverting.</FieldHint>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">AC Output Frequency (Hz, 0xE209)</span>
                  <select
                    value={settings.acOutputFreqHz}
                    onChange={(e) => update('acOutputFreqHz', Number(e.target.value))}
                    className="w-full bg-[#151821] border border-slate-700 px-2.5 py-1.5 text-slate-200 font-mono"
                  >
                    <option value={50}>50 Hz</option>
                    <option value={60}>60 Hz</option>
                  </select>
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
                  onClick={() => pushInverterSettings('inverter')}
                  disabled={pushingInverter}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${pushingInverter ? 'animate-spin' : ''}`} />
                  {pushingInverter ? 'Queueing...' : 'Apply Inverter Settings'}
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
                  onClick={() => pushInverterSettings('battery')}
                  disabled={pushingInverter}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-black font-bold uppercase tracking-wider text-[10px] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${pushingInverter ? 'animate-spin' : ''}`} />
                  {pushingInverter ? 'Queueing...' : 'Apply Battery Protection'}
                </button>
              </div>
            </section>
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
