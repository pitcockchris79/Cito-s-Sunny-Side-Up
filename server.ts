import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { createStorage } from "./server/storage.js";
import { InverterPoller, buildSource, pollerConfigFromEnv } from "./server/poller.js";

const envFiles = ['.env.local', '.env'].filter(p => fs.existsSync(path.resolve(process.cwd(), p)));
if (envFiles.length > 0) {
  dotenv.config({ path: envFiles });
} else {
  dotenv.config();
}

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const API_TOKEN = (process.env.API_TOKEN || '').trim();
const HOST = process.env.HOST || '127.0.0.1';
const isLoopbackHost = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
if (!isLoopbackHost && !API_TOKEN) {
  console.warn(`[security] WARNING: Server is bound to ${HOST} without API_TOKEN! Set API_TOKEN in .env.local before exposing on a LAN.`);
}

app.use(express.json({ limit: '5mb' }));

// Optional Bearer token check (enforced only when API_TOKEN is configured)
const requireAuth: express.RequestHandler = (req, res, next) => {
  if (!API_TOKEN) return next();
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token !== API_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized: invalid or missing Bearer token.' });
  }
  next();
};

const storageMode = (process.env.STORAGE_MODE || 'firebase').toLowerCase();
const storage = createStorage({
  mode: storageMode,
  sqlitePath: process.env.SQLITE_PATH,
});

// Background hardware poller (if enabled via POLLER_ENABLED=true)
const pollerConfig = pollerConfigFromEnv(process.env);
let poller: InverterPoller | null = null;
if (pollerConfig.enabled) {
  try {
    const source = buildSource(pollerConfig);
    poller = new InverterPoller(source, storage, pollerConfig.intervalMs);
    poller.start();
    console.log(`[poller] Background inverter poller active (${pollerConfig.source}, interval ${pollerConfig.intervalMs}ms)`);
  } catch (err) {
    console.warn(`[poller] Failed to initialize poller:`, err);
  }
}


// Initialize Gemini SDK with telemetry header
const ai = process.env.GEMINI_API_KEY 
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    })
  : null;

// Generate realistic seed data for the last 48 hours to give the app immediate high-fidelity visualization
const generateSeedData = () => {
  const seedLogs = [];
  const now = new Date();
  
  // Weather profiles for seed data
  const weatherProfiles = [
    { weather: 'sunny', tempCoeff: 1.0, cloudAtten: 1.0 },
    { weather: 'cloudy', tempCoeff: 0.9, cloudAtten: 0.4 },
    { weather: 'overcast', tempCoeff: 0.8, cloudAtten: 0.15 },
    { weather: 'rainy', tempCoeff: 0.7, cloudAtten: 0.08 },
    { weather: 'shaded', tempCoeff: 0.9, cloudAtten: 0.3 }
  ];

  // Helper to generate logs for a specific day
  const createDayLogs = (daysAgo: number, weatherType: 'sunny' | 'cloudy' | 'overcast') => {
    const profile = weatherProfiles.find(p => p.weather === weatherType) || weatherProfiles[0];
    const logs = [];

    // Daylight hours from 6:00 (6 AM) to 19:00 (7 PM)
    for (let hour = 6; hour <= 19; hour++) {
      const logDate = new Date(now);
      logDate.setDate(now.getDate() - daysAgo);
      logDate.setHours(hour, 0, 0, 0);

      // Normal solar curve factor (bell shape peaking at 13:00)
      const hourOffset = hour - 13; // peak at 13:00
      const solarFactor = Math.max(0, Math.exp(-Math.pow(hourOffset, 2) / 14)); // bell-curve width factor

      if (solarFactor === 0) continue;

      // Base specs: 4000W Max DC Panel Array
      // Max Volts DC = 380V, Max Amps DC = 10.5A
      const baseVolts = 320; // nominal voltage
      const voltageFluc = (Math.sin(hour / 2) * 15) + (Math.random() * 5); // fluctuations
      const solarVolts = Math.round(baseVolts + voltageFluc);

      // Amps follow solar factor, attenuated by weather/cloud profile
      const maxAmps = 10.5;
      const baseAmps = maxAmps * solarFactor * profile.cloudAtten;
      const ampsFluc = (Math.random() * 0.4) - 0.2;
      const solarAmps = Math.max(0.1, Math.round((baseAmps + ampsFluc) * 100) / 100);

      // DC Power (Watts In)
      const solarWatts = Math.round(solarVolts * solarAmps);

      // Inverter Conversion Efficiency (usually 94% - 97.5% for high quality)
      // Efficiency is lower at very low loads or extremely high temperatures
      const baseEff = 96.2; // 96.2% efficiency
      // Drop efficiency slightly as panelTemp rises (panelTemp rises near midday)
      const tempFactor = hour >= 11 && hour <= 15 ? 1.5 : 0.5;
      const efficiency = Number((baseEff - tempFactor - (Math.random() * 0.8)).toFixed(1));

      const inverterWatts = Math.round(solarWatts * (efficiency / 100));
      
      // Inverter AC output usually regulated to standard utility volts (e.g., 240V split-phase AC)
      const inverterVolts = Math.round(240 + (Math.sin(hour / 4) * 3) + (Math.random() * 1.5));
      const inverterAmps = Math.max(0.1, Math.round((inverterWatts / inverterVolts) * 100) / 100);

      // Dynamic variables
      const ambientTemp = 18 + Math.sin((hour - 8) / 3) * 8; // daily temp curve
      const panelTemp = Math.round(ambientTemp + (solarFactor * 25 * profile.cloudAtten)); // panels get hot under direct sun
      const gridFreq = Number((59.95 + (Math.random() * 0.1)).toFixed(2)); // grid stability around 60Hz

      logs.push({
        id: `seed-${daysAgo}-${hour}`,
        timestamp: logDate.toISOString(),
        solarVolts,
        solarAmps,
        solarWatts,
        inverterVolts,
        inverterAmps,
        inverterWatts,
        efficiency,
        lossWatts: solarWatts - inverterWatts,
        panelTemp,
        gridFreq,
        weather: weatherType,
        notes: hour === 13 && daysAgo === 1 ? "Peak solar production under clear skies." : ""
      });
    }
    return logs;
  };

  // Build a 2-day historical dataset
  // Day 1 (yesterday): Sunny day
  // Day 2 (today): Partially cloudy day
  const yesterdayLogs = createDayLogs(1, 'sunny');
  const todayLogs = createDayLogs(0, 'cloudy');

  return [...yesterdayLogs, ...todayLogs].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
};

// Public Health endpoint
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    mode: storageMode === 'local' ? 'local' : 'firebase',
    ts: new Date().toISOString(),
  });
});

// Seed endpoint
app.get("/api/seed-logs", requireAuth, (req, res) => {
  try {
    const seedData = generateSeedData();
    res.json({ logs: seedData });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to generate seed logs." });
  }
});

// Storage mode bootstrap (public)
app.get("/api/bootstrap", (req, res) => {
  res.json({
    mode: storageMode === 'local' ? 'local' : 'firebase',
    apiBase: '',
    requiresToken: Boolean(API_TOKEN),
  });
});

// Inverter link status (USB bridge -> server). Lets the UI show whether the
// inverter is really connected instead of guessing from stale rows.
app.get("/api/bridge/status", requireAuth, (req, res) => {
  try {
    const status = storage.mode === 'local' ? storage.getLinkStatus() : null;
    res.json({ status });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to read link status' });
  }
});

app.post("/api/bridge/status", requireAuth, (req, res) => {
  try {
    storage.upsertLinkStatus(req.body || {});
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to store link status' });
  }
});

// System & Inverter settings + Modbus write command queue (60s TTL, deduped by register)
const settingsFile = path.resolve(process.cwd(), "data", "settings.json");
const COMMAND_TTL_MS = 60_000;
let pendingInverterCommands: Array<{ id: string; addr: number; value: number; label?: string; queuedAt: number }> = [];
let weatherCache: { key: string; fetchedAt: number; payload: any } | null = null;

const pruneExpiredCommands = () => {
  const cutoff = Date.now() - COMMAND_TTL_MS;
  pendingInverterCommands = pendingInverterCommands.filter((c) => c.queuedAt >= cutoff);
};

app.get("/api/settings", requireAuth, (_req, res) => {
  pruneExpiredCommands();
  try {
    if (fs.existsSync(settingsFile)) {
      const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      return res.json({ settings, pendingCommands: pendingInverterCommands.length });
    }
  } catch {}
  res.json({ settings: null, pendingCommands: pendingInverterCommands.length });
});

app.post("/api/settings", requireAuth, (req, res) => {
  pruneExpiredCommands();
  const { settings, inverterWrites } = req.body || {};
  if (settings && typeof settings === "object") {
    try {
      fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
      weatherCache = null; // invalidate weather cache when settings change
    } catch (err) {
      console.error("Failed to save settings:", err);
    }
  }
  if (Array.isArray(inverterWrites)) {
    const now = Date.now();
    for (const w of inverterWrites) {
      if (typeof w?.addr === "number" && typeof w?.value === "number" && Number.isFinite(w.addr) && Number.isFinite(w.value)) {
        // Deduplicate by register address so newer writes supersede stale ones
        pendingInverterCommands = pendingInverterCommands.filter((c) => c.addr !== w.addr);
        pendingInverterCommands.push({
          id: `cmd-${now}-${Math.random().toString(36).slice(2, 7)}`,
          addr: w.addr,
          value: w.value,
          label: typeof w.label === "string" ? w.label : undefined,
          queuedAt: now,
        });
      }
    }
  }
  res.json({ ok: true, queued: pendingInverterCommands.length });
});

app.get("/api/inverter/commands", requireAuth, (_req, res) => {
  pruneExpiredCommands();
  res.json({ commands: pendingInverterCommands });
});

app.post("/api/inverter/commands/ack", requireAuth, (req, res) => {
  const results = Array.isArray(req.body?.results) ? req.body.results : [];
  const doneIds = new Set(results.map((r: any) => r?.id));
  pendingInverterCommands = pendingInverterCommands.filter((c) => !doneIds.has(c.id));
  res.json({ ok: true, remaining: pendingInverterCommands.length });
});

// Weather & Self-Learning PV Forecast endpoint (Open-Meteo default or OpenWeatherMap)
const wmoCondition = (code: number): string => {
  if (code === 0) return "Clear Sky";
  if (code <= 2) return "Partly Cloudy";
  if (code === 3) return "Overcast";
  if (code >= 45 && code <= 48) return "Fog";
  if (code >= 51 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Rain Showers";
  if (code >= 95) return "Thunderstorm";
  return "Cloudy";
};

app.get("/api/weather", requireAuth, async (_req, res) => {
  try {
    let cfg: Record<string, any> = {};
    try {
      if (fs.existsSync(settingsFile)) {
        cfg = JSON.parse(fs.readFileSync(settingsFile, "utf8")) || {};
      }
    } catch {}

    const provider = String(cfg.weatherProvider || "open-meteo");
    if (provider === "disabled") {
      return res.json({ enabled: false });
    }

    const lat = Number.isFinite(Number(cfg.weatherLat)) ? Number(cfg.weatherLat) : 43.6156;
    const lon = Number.isFinite(Number(cfg.weatherLon)) ? Number(cfg.weatherLon) : -84.2472;
    const arrayWatts = Number(cfg.maxSolarArrayWatts) > 0 ? Number(cfg.maxSolarArrayWatts) : 2600;
    const apiKey = String(cfg.weatherApiKey || "").trim();
    const cacheKey = `${provider}:${lat.toFixed(4)}:${lon.toFixed(4)}:${arrayWatts}`;

    let rawWeather: {
      current: { tempC: number; cloudCoverPct: number; irradianceWm2: number; condition: string };
      hourly: Array<{ iso: string; hourLabel: string; dayKey: string; tempC: number; cloudCoverPct: number; irradianceWm2: number; condition: string }>;
    };

    if (weatherCache && weatherCache.key === cacheKey && Date.now() - weatherCache.fetchedAt < 15 * 60 * 1000) {
      rawWeather = weatherCache.payload;
    } else if (provider === "openweathermap" && apiKey) {
      const url = `https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&appid=${encodeURIComponent(apiKey)}&units=metric`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`OpenWeatherMap HTTP ${r.status}`);
      const owm: any = await r.json();
      const list = Array.isArray(owm?.list) ? owm.list.slice(0, 16) : [];
      const hourly = list.map((item: any) => {
        const d = new Date((item.dt || 0) * 1000);
        const hr = d.getHours();
        const clouds = Number(item.clouds?.all) || 0;
        // Approximate clear-sky irradiance curve (W/m²) modulated by cloud cover
        const sunElev = Math.max(0, Math.sin(((hr - 6) / 12) * Math.PI));
        const irr = Math.round(900 * sunElev * (1 - 0.75 * Math.pow(clouds / 100, 3)));
        return {
          iso: d.toISOString(),
          hourLabel: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          dayKey: d.toISOString().slice(0, 10),
          tempC: Number(item.main?.temp) || 0,
          cloudCoverPct: clouds,
          irradianceWm2: irr,
          condition: String(item.weather?.[0]?.description || "Cloudy"),
        };
      });
      const first = hourly[0] || { tempC: 0, cloudCoverPct: 0, irradianceWm2: 0, condition: "Unknown" };
      rawWeather = {
        current: {
          tempC: first.tempC,
          cloudCoverPct: first.cloudCoverPct,
          irradianceWm2: first.irradianceWm2,
          condition: first.condition,
        },
        hourly,
      };
      weatherCache = { key: cacheKey, fetchedAt: Date.now(), payload: rawWeather };
    } else {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,cloud_cover,weather_code,shortwave_radiation&hourly=temperature_2m,cloud_cover,shortwave_radiation,weather_code&forecast_days=2&timezone=auto`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
      const om: any = await r.json();
      const times: string[] = Array.isArray(om?.hourly?.time) ? om.hourly.time : [];
      const temps: number[] = Array.isArray(om?.hourly?.temperature_2m) ? om.hourly.temperature_2m : [];
      const clouds: number[] = Array.isArray(om?.hourly?.cloud_cover) ? om.hourly.cloud_cover : [];
      const rads: number[] = Array.isArray(om?.hourly?.shortwave_radiation) ? om.hourly.shortwave_radiation : [];
      const codes: number[] = Array.isArray(om?.hourly?.weather_code) ? om.hourly.weather_code : [];

      const hourly = times.map((t, idx) => {
        const d = new Date(t);
        return {
          iso: t,
          hourLabel: Number.isNaN(d.getTime()) ? t.slice(11, 16) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          dayKey: t.slice(0, 10),
          tempC: Number(temps[idx]) || 0,
          cloudCoverPct: Number(clouds[idx]) || 0,
          irradianceWm2: Math.max(0, Math.round(Number(rads[idx]) || 0)),
          condition: wmoCondition(Number(codes[idx]) || 0),
        };
      });

      rawWeather = {
        current: {
          tempC: Number(om?.current?.temperature_2m) || 0,
          cloudCoverPct: Number(om?.current?.cloud_cover) || 0,
          irradianceWm2: Math.max(0, Math.round(Number(om?.current?.shortwave_radiation) || 0)),
          condition: wmoCondition(Number(om?.current?.weather_code) || 0),
        },
        hourly,
      };
      weatherCache = { key: cacheKey, fetchedAt: Date.now(), payload: rawWeather };
    }

    // Self-learning PV forecast: correlate actual logged solarWatts by hour with irradiance
    const actualByHourKey = new Map<string, { sum: number; count: number }>();
    const logs = storage.mode === "local" ? storage.listLogs() : [];
    for (const l of logs) {
      if (!l?.timestamp) continue;
      const d = new Date(l.timestamp);
      if (Number.isNaN(d.getTime())) continue;
      // Local YYYY-MM-DDTHH bucket
      const pad = (n: number) => String(n).padStart(2, "0");
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
      const cur = actualByHourKey.get(key) || { sum: 0, count: 0 };
      cur.sum += Math.max(0, Number(l.solarWatts) || 0);
      cur.count += 1;
      actualByHourKey.set(key, cur);
    }

    // Learn empirical array derate factor from matched daylight hours (irradiance >= 80 W/m²)
    const ratios: number[] = [];
    for (const h of rawWeather.hourly) {
      const hrKey = h.iso.slice(0, 13);
      const act = actualByHourKey.get(hrKey);
      if (act && act.count > 0 && h.irradianceWm2 >= 80) {
        const avgW = act.sum / act.count;
        const theoreticalW = arrayWatts * (h.irradianceWm2 / 1000);
        if (theoreticalW > 20 && avgW > 5) {
          const ratio = avgW / theoreticalW;
          if (ratio >= 0.15 && ratio <= 1.15) ratios.push(ratio);
        }
      }
    }

    const defaultDerate = 0.78;
    let learnedDerate = defaultDerate;
    if (ratios.length > 0) {
      ratios.sort((a, b) => a - b);
      const med = ratios[Math.floor(ratios.length / 2)];
      // Smoothly blend empirical median with default as more daylight hours are observed
      const weight = Math.min(0.85, ratios.length / 10);
      learnedDerate = Math.max(0.25, Math.min(1.0, defaultDerate * (1 - weight) + med * weight));
    }

    const enrichedHourly = rawWeather.hourly.map((h) => {
      const hrKey = h.iso.slice(0, 13);
      const act = actualByHourKey.get(hrKey);
      const actualPvWatts = act && act.count > 0 ? Math.round(act.sum / act.count) : null;
      const forecastPvWatts = Math.round(arrayWatts * (h.irradianceWm2 / 1000) * learnedDerate);
      return { ...h, actualPvWatts, forecastPvWatts };
    });

    const days = Array.from(new Set(enrichedHourly.map((h) => h.dayKey)));
    const todayKey = days[0] || "";
    const tomorrowKey = days[1] || "";
    const sumKwh = (day: string) =>
      Math.round(
        (enrichedHourly.filter((h) => h.dayKey === day).reduce((s, h) => s + h.forecastPvWatts, 0) / 1000) * 100
      ) / 100;

    res.json({
      enabled: true,
      provider,
      lat,
      lon,
      arrayWatts,
      current: rawWeather.current,
      learnedDeratePct: Math.round(learnedDerate * 100),
      learnedHours: ratios.length,
      todayForecastKwh: sumKwh(todayKey),
      tomorrowForecastKwh: sumKwh(tomorrowKey),
      hourly: enrichedHourly,
    });
  } catch (err: any) {
    console.error("[weather] Fetch failed:", err?.message || err);
    res.status(502).json({ enabled: true, error: err?.message || "Failed to fetch weather data" });
  }
});

// Telemetry logs CRUD endpoints (works for local SQLite mode and USB serial ingestion)
app.get("/api/logs", requireAuth, (req, res) => {
  try {
    if (storage.mode === 'local') {
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const logs = storage.listLogs(limit);
      return res.json({ logs });
    }
    res.json({ logs: [] });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to fetch logs" });
  }
});

app.post("/api/logs", requireAuth, (req, res) => {
  try {
    const { logs } = req.body;
    if (!Array.isArray(logs)) {
      return res.status(400).json({ error: "Invalid payload: 'logs' must be an array." });
    }
    if (storage.mode === 'local') {
      storage.upsertLogs(logs);
      return res.json({ ok: true, count: logs.length });
    }
    res.json({ ok: true, count: logs.length, note: "Cloud/Firestore mode active" });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to persist logs" });
  }
});

app.delete("/api/logs/:id", requireAuth, (req, res) => {
  try {
    if (storage.mode === 'local') {
      storage.deleteLog(req.params.id);
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to delete log" });
  }
});

app.delete("/api/logs", requireAuth, (req, res) => {
  try {
    if (storage.mode === 'local') {
      storage.deleteAllLogs();
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to clear logs" });
  }
});

app.get("/api/poller/status", (req, res) => {
  if (!poller) {
    return res.json({ enabled: false, running: false, source: pollerConfig.source });
  }
  res.json(poller.status());
});

app.post("/api/poller/tick", requireAuth, async (req, res) => {
  try {
    if (poller) {
      const result = await poller.tickOnce();
      return res.json(result);
    }
    const source = buildSource(pollerConfig);
    const tempPoller = new InverterPoller(source, storage, pollerConfig.intervalMs);
    const result = await tempPoller.tickOnce();
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message || "Poller tick failed" });
  }
});

function pearsonR(xs: number[], ys: number[]): number | null {
  if (xs.length < 3 || xs.length !== ys.length) return null;
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den > 1e-9 ? num / den : null;
}

function describeCorr(r: number | null, posText: string, negText: string, flatText: string): string {
  if (r === null) return flatText;
  const abs = Math.abs(r);
  const strength = abs >= 0.7 ? 'Strong' : abs >= 0.4 ? 'Moderate' : 'Weak';
  const sign = r >= 0 ? `+${r.toFixed(2)}` : r.toFixed(2);
  if (abs < 0.25) return `${flatText} (r = ${sign})`;
  return `${strength} ${r > 0 ? 'positive' : 'negative'} correlation (r = ${sign}): ${r > 0 ? posText : negText}`;
}

// Local offline solar/inverter engineering & data-analyst diagnostic generator (fallback when Gemini is unavailable)
function buildLocalDiagnosticReport(logs: any[], systemCapacityW: number): string {
  const latest = logs[logs.length - 1] || {};
  const extra = latest.extra || {};
  const totalInputW = logs.reduce((s, l) => s + (Number(l.solarWatts) || 0), 0);
  const totalOutputW = logs.reduce((s, l) => s + (Number(l.inverterWatts) || 0), 0);
  const avgPV = totalInputW / logs.length;
  const avgAC = totalOutputW / logs.length;
  const peakPV = Math.max(...logs.map((l) => Number(l.solarWatts) || 0));
  const peakAC = Math.max(...logs.map((l) => Number(l.inverterWatts) || 0));

  const battV = Number(extra.batteryVolts ?? latest.batteryVolts) || 0;
  const battSoc = Number(latest.batterySoC);
  const mainsV = Number(extra.mainsVolts) || 0;
  const gridHz = Number(extra.gridFreq ?? latest.gridFreq) || 0;
  const heatsinkC = Number(extra.inverterHeatsinkC ?? extra.heatsinkTempC ?? latest.panelTemp) || 0;
  const mpptC = Number(extra.mpptHeatsinkC ?? extra.dcdcTempC) || 0;
  const busV = Number(extra.busVolts) || 0;
  const mode = extra.mode || latest.systemMode || 'hybrid';

  // Extract time-series vectors for correlation analysis
  const pvSeries = logs.map((l) => Number(l.solarWatts) || 0);
  const acSeries = logs.map((l) => Number(l.inverterWatts) || 0);
  const battSeries = logs.map((l) => Number((l.extra || {}).batteryVolts ?? l.batteryVolts) || 0);
  const tempSeries = logs.map((l) => Number((l.extra || {}).inverterHeatsinkC ?? (l.extra || {}).heatsinkTempC ?? l.panelTemp) || 0);
  const mainsSeries = logs.map((l) => Number((l.extra || {}).mainsVolts) || 0);

  const rPvBatt = pearsonR(pvSeries, battSeries);
  const rAcBatt = pearsonR(acSeries, battSeries);
  const rAcTemp = pearsonR(acSeries, tempSeries);
  const rPvTemp = pearsonR(pvSeries, tempSeries);

  const validBatt = battSeries.filter((v) => v > 0);
  const battMin = validBatt.length ? Math.min(...validBatt) : 0;
  const battMax = validBatt.length ? Math.max(...validBatt) : 0;
  const validMains = mainsSeries.filter((v) => v > 0);
  const mainsMin = validMains.length ? Math.min(...validMains) : 0;
  const mainsMax = validMains.length ? Math.max(...validMains) : 0;

  const correlations: string[] = [
    `**PV Generation ↔ Battery Voltage:** ${describeCorr(
      rPvBatt,
      'Solar input is actively lifting battery bank voltage as expected during bulk/absorption charging.',
      'Battery voltage drops even as PV rises (heavy concurrent load or high internal resistance).',
      'Steady / insufficient variance yet (PV or battery voltage is flat in this window).'
    )}`,
    `**AC Load ↔ Battery Voltage Sag:** ${describeCorr(
      rAcBatt,
      'Battery voltage stays supported during AC loads (solar/grid assist active).',
      'Higher AC load pulls down battery voltage — normal under discharge; watch for >1.5 V sag.',
      'No AC load variation yet to measure battery voltage sag.'
    )}`,
    `**AC Load ↔ Inverter Heatsink Temp:** ${describeCorr(
      rAcTemp,
      'Inverter heatsink warms proportionally with AC output load (normal thermal behavior).',
      'Heatsink cools despite load (active fan ramp-up working well).',
      'Thermal baseline steady (no load-driven heat ramp in this window).'
    )}`,
    `**PV Power ↔ Thermal Rise:** ${describeCorr(
      rPvTemp,
      'MPPT/inverter temperature rises with solar harvest.',
      'Temperature decouples from PV output.',
      'PV thermal coupling flat (no solar heat load yet).'
    )}`,
  ];

  if (validBatt.length > 1) {
    correlations.push(`**Battery Voltage Spread:** \`${battMin.toFixed(1)} V – ${battMax.toFixed(1)} V\` (Δ ${(battMax - battMin).toFixed(2)} V across ${validBatt.length} samples).`);
  }
  if (validMains.length > 1) {
    correlations.push(`**Utility Mains Spread:** \`${mainsMin.toFixed(1)} V – ${mainsMax.toFixed(1)} V\` (Δ ${(mainsMax - mainsMin).toFixed(1)} V — ${mainsMax - mainsMin < 6 ? 'very clean grid' : 'noticeable line swing'}).`);
  }

  const findings: string[] = [];
  const recs: string[] = [];

  if (battV > 0 && battV < 23.5) {
    findings.push(`**Low Battery Voltage (${battV.toFixed(1)} V):** Approaching low-voltage warning/cutoff threshold.`);
    recs.push('Reduce non-essential AC loads or enable utility AC charging (`0xE20F` = Solar + Utility) until battery recovers above 25.5 V.');
  } else if (battV >= 23.5) {
    findings.push(`**Battery Bank Healthy (${battV.toFixed(1)} V${Number.isFinite(battSoc) ? `, ${battSoc}% SoC` : ''}):** Operating cleanly within 24V nominal range.`);
  }

  if (mainsV > 0) {
    const gridOk = mainsV >= 110 && mainsV <= 126 && (gridHz === 0 || (gridHz >= 59.5 && gridHz <= 60.5));
    findings.push(`**Utility Grid Input (${mainsV.toFixed(1)} V / ${gridHz.toFixed(2)} Hz):** ${gridOk ? 'Stable North American 120V/60Hz utility feed.' : 'Voltage or frequency outside tight UPS window.'}`);
  }

  if (heatsinkC > 55) {
    findings.push(`**Elevated Inverter Temp (${heatsinkC.toFixed(1)} °C):** Heatsink is running warm.`);
    recs.push('Inspect inverter cooling fan intakes and ensure at least 20 cm clearance around vents.');
  } else if (heatsinkC > 0) {
    findings.push(`**Thermal Status Nominal:** Inverter heatsink at **${heatsinkC.toFixed(1)} °C**${mpptC > 0 ? `, MPPT/DC-DC at **${mpptC.toFixed(1)} °C**` : ''}.`);
  }

  if (peakPV === 0) {
    findings.push('**Zero PV Generation in Window:** Panels are currently idle (night/pre-sunrise or PV breaker open).');
    recs.push('Verify PV input voltage climbs after sunrise; if it remains 0 V in direct sun, check the DC PV isolator breaker and MC4 polarity.');
  } else if (systemCapacityW > 0) {
    const utilPct = ((peakPV / systemCapacityW) * 100).toFixed(1);
    findings.push(`**PV Array Utilization:** Peak **${peakPV.toFixed(0)} W** (${utilPct}% of ${systemCapacityW} W rated capacity).`);
  }

  if (recs.length === 0) {
    recs.push('Shift heavy AC appliances to peak solar hours (10:00–15:00) to maximize direct solar self-consumption.');
    recs.push('If using LiFePO4 batteries, verify Equalization Duration (`0xE010`) is set to `0` and Charge Low-Temp Limit (`0xE016`) is `0 °C` in Settings.');
  }

  return [
    `### 1. System Performance Executive Summary *(Data Analyst Engine)*`,
    `- **Samples Analyzed:** ${logs.length} readings | **Current Mode:** \`${mode}\``,
    `- **Average / Peak PV Input:** ${avgPV.toFixed(1)} W avg / ${peakPV.toFixed(0)} W peak (Array rating: ${systemCapacityW || 2400} W)`,
    `- **Average / Peak AC Output:** ${avgAC.toFixed(1)} W avg / ${peakAC.toFixed(0)} W peak${busV > 0 ? ` | **DC Bus:** ${busV.toFixed(1)} V` : ''}`,
    ``,
    `### 2. Cross-Signal Data Correlations (What the Data Correlates To)`,
    ...correlations.map((c) => `- ${c}`),
    ``,
    `### 3. Hardware & Telemetry Diagnostics`,
    ...findings.map((f) => `- ${f}`),
    ``,
    `### 4. Energy Totals Tracked`,
    `- **PV Input:** ${(Number(extra.pvKwh) || 0).toFixed(3)} kWh | **Inverter AC:** ${(Number(extra.acTotalKwh) || 0).toFixed(3)} kWh | **Mains Grid:** ${(Number(extra.acMainsKwh) || 0).toFixed(3)} kWh | **Battery Used:** ${(Number(extra.batteryUsedKwh) || 0).toFixed(3)} kWh`,
    ``,
    `### 5. Actionable Recommendations`,
    ...recs.map((r, i) => `${i + 1}. ${r}`),
  ].join('\n');
}

// AI analysis endpoint (uses Gemini when GEMINI_API_KEY is configured, falls back to local diagnostic engine)
app.post("/api/analyze-performance", requireAuth, async (req, res) => {
  try {
    const { logs: bodyLogs, systemCapacityW, range = 'ALL' } = req.body || {};

    if (!ai) {
      return res.status(400).json({ 
        error: "Gemini API Key is not configured. Please add your GEMINI_API_KEY in the Secrets panel." 
      });
    }

    // In local SQLite mode, analyze 100% of the database directly on the server
    // instead of forcing the browser to upload megabytes of JSON.
    const allLogs =
      storage.mode === 'local'
        ? storage.listLogs().reverse()
        : Array.isArray(bodyLogs)
        ? bodyLogs
        : [];

    if (allLogs.length === 0) {
      return res.status(400).json({ error: "No log records provided for performance analysis." });
    }

    const rangeMsMap: Record<string, number> = {
      '1H': 60 * 60 * 1000,
      '6H': 6 * 60 * 60 * 1000,
      '24H': 24 * 60 * 60 * 1000,
      '7D': 7 * 24 * 60 * 60 * 1000,
    };
    const windowMs = rangeMsMap[String(range).toUpperCase()];
    let logs = allLogs;
    if (windowMs) {
      const latestTs = new Date(allLogs[allLogs.length - 1].timestamp).getTime();
      if (Number.isFinite(latestTs)) {
        const cutoff = latestTs - windowMs;
        const filtered = allLogs.filter((l: any) => new Date(l.timestamp).getTime() >= cutoff);
        if (filtered.length > 0) logs = filtered;
      }
    }

    // Evenly sample up to 40 points across the selected window in compact CSV format
    // so Gemini processes the full curve in a few seconds instead of timing out.
    const maxSamples = 40;
    const step = logs.length > maxSamples ? Math.ceil(logs.length / maxSamples) : 1;
    const recentLogs =
      step > 1
        ? logs.filter((_, idx) => idx % step === 0 || idx === logs.length - 1)
        : logs;
    const summaryCsv = [
      "date,time,mode,soc%,dcV,dcA,dcW,acV,acA,acW,eff%,lossW,tempC",
      ...recentLogs.map((l: any) => {
        const d = new Date(l.timestamp);
        const dt = d.toLocaleDateString([], { month: 'short', day: '2-digit' });
        const tm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const soc = l.batterySoC !== undefined ? l.batterySoC : "";
        return `${dt},${tm},${l.systemMode || "hybrid"},${soc},${l.solarVolts},${l.solarAmps},${l.solarWatts},${l.inverterVolts},${l.inverterAmps},${l.inverterWatts},${l.efficiency},${l.lossWatts},${l.panelTemp ?? ""}`;
      }),
    ].join("\n");

    // Calculate aggregated metrics for the AI prompt
    const totalInputW = logs.reduce((sum, l) => sum + (Number(l.solarWatts) || 0), 0);
    const totalOutputW = logs.reduce((sum, l) => sum + (Number(l.inverterWatts) || 0), 0);
    const avgEff = logs.reduce((sum, l) => sum + (Number(l.efficiency) || 0), 0) / logs.length;
    let peakDC = 0;
    let peakAC = 0;
    for (const l of logs) {
      const s = Number(l.solarWatts) || 0;
      const i = Number(l.inverterWatts) || 0;
      if (s > peakDC) peakDC = s;
      if (i > peakAC) peakAC = i;
    }
    const avgLoss = logs.reduce((sum, l) => sum + (Number(l.lossWatts) || 0), 0) / logs.length;

    const weatherCounts = logs.reduce((acc: any, l) => {
      acc[l.weather || 'unknown'] = (acc[l.weather || 'unknown'] || 0) + 1;
      return acc;
    }, {});

    const modeCounts = logs.reduce((acc: any, l) => {
      const mode = l.systemMode || 'grid-tied';
      acc[mode] = (acc[mode] || 0) + 1;
      return acc;
    }, {});

    const batteryLogs = logs.filter(l => l.batterySoC !== undefined);
    const avgBatterySoC = batteryLogs.length > 0
      ? (batteryLogs.reduce((sum, l) => sum + (l.batterySoC || 0), 0) / batteryLogs.length).toFixed(1) + "%"
      : "N/A";

    // Load real hardware specs from data/settings.json so AI Diagnostics always uses
    // the configured solar array rating and battery bank profile (not a hardcoded 4000W).
    let savedSettings: Record<string, any> = {};
    try {
      if (fs.existsSync(settingsFile)) {
        savedSettings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) || {};
      }
    } catch {}
    const effectiveCapacityW =
      (typeof savedSettings.maxSolarArrayWatts === "number" && savedSettings.maxSolarArrayWatts > 0)
        ? savedSettings.maxSolarArrayWatts
        : (typeof systemCapacityW === "number" && systemCapacityW > 0 ? systemCapacityW : 4000);
    const batteryProfile = savedSettings.batteryNominalVolts
      ? `${savedSettings.batteryNominalVolts}V ${savedSettings.batteryType || "Battery"}${savedSettings.batteryCapacityAh > 0 ? ` (${savedSettings.batteryCapacityAh} Ah)` : ""}`
      : "Unknown";

    const prompt = `
You are an expert solar power engineer, inverter hardware diagnostic tool, and system consultant.
Analyze the following solar installation logs. The system has a rated DC solar array capacity of ${effectiveCapacityW} Watts and a ${batteryProfile} battery bank.

Aggregated Metrics:
- Total Log Entries: ${logs.length}
- Average DC Solar Power Input: ${(totalInputW / logs.length).toFixed(1)} W
- Average AC Inverter Power Output: ${(totalOutputW / logs.length).toFixed(1)} W
- Calculated Average Inverter Efficiency: ${avgEff.toFixed(1)}%
- Peak Solar Array DC Power: ${peakDC} W
- Peak Inverter AC Power Output: ${peakAC} W
- Average System Power Loss: ${avgLoss.toFixed(1)} W
- Weather conditions recorded: ${JSON.stringify(weatherCounts)}
- System modes recorded: ${JSON.stringify(modeCounts)}
- Average Battery State of Charge (SoC): ${avgBatterySoC}

Detailed Log Entries (evenly sampled CSV across window ${range}):
${summaryCsv}

Provide a highly professional, expert-level, and visually structured solar health diagnostic report in clean Markdown format with the following sections:

### 1. 📊 System Performance Executive Summary
Provide a high-level summary of the overall health of the system. Compare performance across the logged system modes (such as off-grid, hybrid, and grid-tied). Note whether conversion levels look normal and whether generation curves conform to expected patterns.

### 2. ⚡ Inverter Efficiency & Mode Diagnostic
Explain the conversion efficiency metrics. Note if the average efficiency (${avgEff.toFixed(1)}%) is optimal for typical string/micro-inverters (optimal is usually 94%-98%). 
Detail how the inverter behaves during different system topologies:
- Grid-tied: Power feedback directly into the public grid.
- Hybrid: Energy management buffer, battery charging/discharging loops.
- Off-grid: Independent standalone behavior, lack of grid frequency locking, and load limits.
Analyze if efficiency changes under high loads, elevated panel/ambient temperatures, or low-voltage start-ups. Look for thermal throttling or inverter clipping.

### 3. 🔍 Anomalies, Batteries & Bottlenecks
Identify potential issues if any exist (such as: excessive conversion losses, sub-optimal voltage thresholds, battery over-discharge risks, potential shading patterns, dirty panels causing reduced current, or grid voltage instability). Be highly specific based on the data points.

### 4. 💡 Actionable Optimization Recommendations
Provide 3-4 highly specific and actionable recommendations to improve performance, maintain battery health (if SoC is present), or optimize energy usage. Mention cleaning, venting, load shifting (running heavy loads during peak generation), or physical adjustments (tilt/azimuth).

Keep your language clear, encouraging, and authoritative. Do not use generic placeholders.
    `;

    const t0 = Date.now();
    const primaryModel = (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
    const candidateModels = Array.from(
      new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"])
    );

    let response: any = null;
    let usedModel = primaryModel;
    let lastErr: any = null;

    for (const modelName of candidateModels) {
      try {
        console.log(`[AI] Running ${modelName} on ${logs.length} records (range=${range}, sampled=${recentLogs.length})...`);
        const callPromise = ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction: "You are Sunny Side Up, a smart AI diagnostic engineer for solar energy systems and grid-tie/hybrid inverters.",
            temperature: 0.5,
          }
        });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`${modelName} timed out after 20s`)), 20000)
        );
        response = await Promise.race([callPromise, timeoutPromise]);
        usedModel = modelName;
        break;
      } catch (err: any) {
        lastErr = err;
        console.warn(`[AI] ${modelName} failed (${err?.status || err?.code || err?.message}), trying next fallback...`);
      }
    }

    if (!response) {
      throw lastErr || new Error("All Gemini models are currently unavailable.");
    }
    console.log(`[AI] Completed with ${usedModel} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

    res.json({
      timestamp: new Date().toISOString(),
      report: response.text || buildLocalDiagnosticReport(logs, Number(systemCapacityW) || 2400)
    });

  } catch (err: any) {
    console.error("Gemini API Error (falling back to local diagnostics):", err?.message || err);
    const { logs, systemCapacityW } = req.body || {};
    if (Array.isArray(logs) && logs.length > 0) {
      return res.json({
        timestamp: new Date().toISOString(),
        report: buildLocalDiagnosticReport(logs, Number(systemCapacityW) || 2400),
      });
    }
    res.status(500).json({ error: err.message || "Failed to generate AI performance report." });
  }
});

// Vite middleware setup or production static files serving
async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production") {
    console.log("Starting server in DEVELOPMENT mode with Vite Middleware...");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Starting server in PRODUCTION mode...");
    const distPath = path.join(process.cwd(), 'dist');
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found' });
    });
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Solar Logger Server running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (mode: ${storageMode})`);
  });

  // Loopback-only telemetry listener.
  //
  // The Helios Grid python bridge polls GET /api/telemetry once a second. It
  // sends no Authorization header, and putting a token in the URL would leak
  // it into the process table and the logs. So the bridge talks to this
  // second listener, which is bound to 127.0.0.1 only: no auth needed
  // because nothing outside this machine can reach it.
  const telemetryApp = express();
  telemetryApp.get('/api/telemetry', (_req, res) => {
    res.json(buildTelemetrySnapshot());
  });
  const telemetryPort = Number(process.env.TELEMETRY_PORT) || 3101;
  telemetryApp.listen(telemetryPort, '127.0.0.1', () => {
    console.log(`Telemetry snapshot listener on http://127.0.0.1:${telemetryPort}/api/telemetry`);
  });
}

startServer();
