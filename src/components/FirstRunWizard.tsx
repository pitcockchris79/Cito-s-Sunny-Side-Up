import React, { useState } from 'react';
import { Sun, User, Battery, Sparkles, CloudSun, CheckCircle2, ArrowRight, ArrowLeft, MapPin, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  PROTOCOLS,
  DEFAULT_PROTOCOL_ID,
  DEFAULT_MODEL_ID,
  getModelsForProtocol,
  getModelById,
  getProtocolById,
  type ProtocolId,
} from '../lib/inverters';

interface FirstRunWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onComplete: (saved: { maxSolarArrayWatts: number; utilityRate: number }) => void;
}

export const FirstRunWizard: React.FC<FirstRunWizardProps> = ({ isOpen, onClose, onComplete }) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [inverterProtocol, setInverterProtocol] = useState<ProtocolId>(DEFAULT_PROTOCOL_ID);
  const [inverterModelId, setInverterModelId] = useState<string>(DEFAULT_MODEL_ID);
  const [inverterModel, setInverterModel] = useState('PowMr LMV3K24V-H (24V 3000W Hybrid)');

  const handleProtocolChange = (nextProtocol: ProtocolId) => {
    setInverterProtocol(nextProtocol);
    const models = getModelsForProtocol(nextProtocol);
    if (models.length > 0) {
      const m = models[0];
      setInverterModelId(m.id);
      setInverterModel(m.displayName);
      setBatteryNominalVolts(m.nominalVolts);
      setBatteryCapacityAh(m.defaultBatteryAh);
      setMaxSolarArrayWatts(m.maxPvWatts);
    }
  };

  const handleModelChange = (nextModelId: string) => {
    setInverterModelId(nextModelId);
    const m = getModelById(nextModelId);
    setInverterModel(m.displayName);
    setBatteryNominalVolts(m.nominalVolts);
    setBatteryCapacityAh(m.defaultBatteryAh);
    setMaxSolarArrayWatts(m.maxPvWatts);
  };

  const [maxSolarArrayWatts, setMaxSolarArrayWatts] = useState(2600);
  const [batteryType, setBatteryType] = useState<'LiFePO4' | 'Flooded' | 'AGM' | 'Gel' | 'User'>('LiFePO4');
  const [batteryNominalVolts, setBatteryNominalVolts] = useState(24);
  const [batteryCapacityAh, setBatteryCapacityAh] = useState(100);
  const [utilityRate, setUtilityRate] = useState(0.16);

  const [geminiModel, setGeminiModel] = useState('gemini-3.5-flash-lite');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [weatherProvider, setWeatherProvider] = useState<'open-meteo' | 'openweathermap' | 'disabled'>('open-meteo');
  const [weatherLat, setWeatherLat] = useState(43.6156);
  const [weatherLon, setWeatherLon] = useState(-84.2472);
  const [weatherApiKey, setWeatherApiKey] = useState('');

  if (!isOpen) return null;

  const detectLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setWeatherLat(Number(pos.coords.latitude.toFixed(4)));
        setWeatherLon(Number(pos.coords.longitude.toFixed(4)));
      },
      () => {}
    );
  };

  const handleFinish = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch('/api/onboarding', {
        method: 'POST',
        body: JSON.stringify({
          username,
          email,
          inverterProtocol,
          inverterModelId,
          inverterModel,
          maxSolarArrayWatts,
          batteryType,
          batteryNominalVolts,
          batteryCapacityAh,
          utilityRate,
          weatherProvider,
          weatherLat,
          weatherLon,
          weatherApiKey,
          geminiApiKey,
          geminiModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      if (data.settings) {
        localStorage.setItem('sunny_system_settings', JSON.stringify(data.settings));
      }
      localStorage.setItem('sunny_onboarding_done', '1');
      onComplete({ maxSolarArrayWatts, utilityRate });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not save setup settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = () => {
    localStorage.setItem('sunny_onboarding_done', '1');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 font-mono">
      <div className="bg-[#0e1015] border border-slate-700 w-full max-w-2xl shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#111318]">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-yellow-500/15 border border-yellow-500/40 text-yellow-400">
              <Sun className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-widest text-white">
                Welcome to Sunny Side Up
              </h2>
              <p className="text-[10px] text-slate-400 uppercase mt-0.5">
                First-Run Device Registration &amp; System Setup · Step {step} of 3
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="text-slate-500 hover:text-white p-1 cursor-pointer"
            title="Skip setup for now"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="grid grid-cols-3 border-b border-slate-800 bg-[#12151d] text-[10px] font-bold uppercase tracking-wider">
          <button
            type="button"
            onClick={() => setStep(1)}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
              step === 1 ? 'border-yellow-500 text-yellow-400' : 'border-transparent text-slate-500'
            }`}
          >
            <User className="w-3.5 h-3.5" /> 1. Account
          </button>
          <button
            type="button"
            onClick={() => setStep(2)}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
              step === 2 ? 'border-emerald-400 text-emerald-400' : 'border-transparent text-slate-500'
            }`}
          >
            <Battery className="w-3.5 h-3.5" /> 2. Solar &amp; Bank
          </button>
          <button
            type="button"
            onClick={() => setStep(3)}
            className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
              step === 3 ? 'border-sky-400 text-sky-400' : 'border-transparent text-slate-500'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" /> 3. AI &amp; Weather
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs">
          {step === 1 && (
            <div className="space-y-4">
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Register your local Sunny Side Up console. Your profile stays stored locally on your machine in{' '}
                <code className="text-yellow-400">data/settings.json</code> and personalizes your PDF &amp; AI diagnostic reports.
              </p>
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Your Name / Username</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. Chris"
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                />
              </label>
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Email Address (Optional)</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Inverter Brand / Protocol</span>
                  <select
                    value={inverterProtocol}
                    onChange={(e) => handleProtocolChange(e.target.value as ProtocolId)}
                    className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                  >
                    {PROTOCOLS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.shortName} {p.status === 'beta' ? '(Beta)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Model Profile</span>
                  <select
                    value={inverterModelId}
                    onChange={(e) => handleModelChange(e.target.value)}
                    className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                  >
                    {getModelsForProtocol(inverterProtocol).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-[10px] text-slate-400">
                Transport: <span className="text-yellow-400">{getProtocolById(inverterProtocol).transport}</span> — selecting a profile auto-fills recommended defaults for Step 2.
              </p>
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Custom Display Label (Optional)</span>
                <input
                  type="text"
                  value={inverterModel}
                  onChange={(e) => setInverterModel(e.target.value)}
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                />
              </label>
            </div>
          )}

          {step === 2 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Solar Array Size (Watts)</span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  step={50}
                  value={maxSolarArrayWatts}
                  onChange={(e) => setMaxSolarArrayWatts(Number(e.target.value))}
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                />
              </label>
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Battery Chemistry</span>
                <select
                  value={batteryType}
                  onChange={(e) => setBatteryType(e.target.value as any)}
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                >
                  <option value="LiFePO4">LiFePO4 (Lithium Iron Phosphate)</option>
                  <option value="Flooded">Flooded Lead-Acid</option>
                  <option value="AGM">AGM / Sealed Lead-Acid</option>
                  <option value="Gel">Gel</option>
                  <option value="User">User / Custom</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Nominal Bank Voltage</span>
                <select
                  value={batteryNominalVolts}
                  onChange={(e) => setBatteryNominalVolts(Number(e.target.value))}
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                >
                  <option value={12}>12V</option>
                  <option value={24}>24V</option>
                  <option value={48}>48V</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Rated Battery Capacity (Ah)</span>
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={batteryCapacityAh}
                  onChange={(e) => setBatteryCapacityAh(Number(e.target.value))}
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Local Utility Electricity Rate ($ / kWh)</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.01}
                  value={utilityRate}
                  onChange={(e) => setUtilityRate(Number(e.target.value))}
                  className="w-full bg-[#151821] border border-slate-700 px-3 py-2 text-white"
                />
              </label>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="p-3.5 bg-[#151821] border border-slate-800 space-y-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-yellow-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> AI Diagnostics (Google Gemini)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">AI Model</span>
                    <select
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      className="w-full bg-[#0e1015] border border-slate-700 px-2.5 py-2 text-white"
                    >
                      <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite (Fastest)</option>
                      <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite</option>
                      <option value="gemini-3.8-flash">Gemini 3.8 Flash (Deepest)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Gemini API Key (Optional)</span>
                    <input
                      type="password"
                      value={geminiApiKey}
                      onChange={(e) => setGeminiApiKey(e.target.value)}
                      placeholder="Leave blank to keep existing"
                      className="w-full bg-[#0e1015] border border-slate-700 px-2.5 py-2 text-white"
                    />
                  </label>
                </div>
                <p className="text-[10px] text-slate-400">
                  Get a free key at{' '}
                  <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="text-yellow-400 underline">
                    aistudio.google.com/apikey
                  </a>
                  . Saved locally to <code className="text-slate-300">.env.local</code> — activates immediately with no restart.
                </p>
              </div>

              <div className="p-3.5 bg-[#151821] border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-sky-400 flex items-center gap-1.5">
                    <CloudSun className="w-3.5 h-3.5" /> Weather &amp; Solar Forecast API
                  </span>
                  <button
                    type="button"
                    onClick={detectLocation}
                    className="text-[10px] text-sky-300 hover:text-white flex items-center gap-1 uppercase cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" /> Detect Location
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Provider</span>
                    <select
                      value={weatherProvider}
                      onChange={(e) => setWeatherProvider(e.target.value as any)}
                      className="w-full bg-[#0e1015] border border-slate-700 px-2.5 py-2 text-white"
                    >
                      <option value="open-meteo">Open-Meteo (Free)</option>
                      <option value="openweathermap">OpenWeatherMap</option>
                      <option value="disabled">Disabled</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Latitude</span>
                    <input
                      type="number"
                      step={0.0001}
                      value={weatherLat}
                      onChange={(e) => setWeatherLat(Number(e.target.value))}
                      className="w-full bg-[#0e1015] border border-slate-700 px-2.5 py-2 text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">Longitude</span>
                    <input
                      type="number"
                      step={0.0001}
                      value={weatherLon}
                      onChange={(e) => setWeatherLon(Number(e.target.value))}
                      className="w-full bg-[#0e1015] border border-slate-700 px-2.5 py-2 text-white"
                    />
                  </label>
                  {weatherProvider === 'openweathermap' && (
                    <label className="block sm:col-span-3">
                      <span className="text-[10px] uppercase text-slate-300 font-bold block mb-1">OpenWeatherMap API Key</span>
                      <input
                        type="password"
                        value={weatherApiKey}
                        onChange={(e) => setWeatherApiKey(e.target.value)}
                        placeholder="Paste OWM API key..."
                        className="w-full bg-[#0e1015] border border-slate-700 px-2.5 py-2 text-white"
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="px-3 py-2 bg-rose-500/10 border border-rose-500/40 text-rose-300 text-[11px]">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-800 bg-[#111318]">
          <button
            type="button"
            onClick={step === 1 ? handleSkip : () => setStep((s) => (s === 3 ? 2 : 1))}
            className="px-4 py-2 text-[10px] font-bold uppercase tracking-wider bg-[#1a1c20] hover:bg-slate-800 border border-slate-700 text-slate-300 flex items-center gap-1.5 cursor-pointer"
          >
            {step === 1 ? 'Skip for Now' : (<><ArrowLeft className="w-3.5 h-3.5" /> Back</>)}
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              className="px-5 py-2 text-[10px] font-bold uppercase tracking-wider bg-yellow-500 hover:bg-yellow-400 text-black flex items-center gap-1.5 cursor-pointer"
            >
              Next <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFinish}
              disabled={saving}
              className="px-5 py-2 text-[10px] font-bold uppercase tracking-wider bg-emerald-500 hover:bg-emerald-400 text-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Complete Setup & Launch'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
