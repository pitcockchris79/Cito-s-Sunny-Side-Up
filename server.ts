import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { createStorage } from "./server/storage.js";
import { InverterPoller, buildSource, pollerConfigFromEnv } from "./server/poller.js";
import {
  PROTOCOLS,
  INVERTER_MODELS,
  DEFAULT_PROTOCOL_ID,
  DEFAULT_MODEL_ID,
  getModelById,
  getProtocolById,
  type ProtocolId,
} from "./src/lib/inverters.js";
import {
  parseRawFrame,
  listImplementedDrivers,
  buildExpectedSpec,
  compareRawAgainstExpected,
} from "./server/drivers/index.js";
import { sanitizeIngestedLog, type SocState } from "./server/ingestion.js";
import { lttbDownsample } from "./src/lib/metrics.js";
import { LanDiscoveryService, DISCOVERY_UDP_PORT, detectLanIpv4 } from "./server/discovery.js";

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

app.use(express.json({ limit: '25mb' }));
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && req.path.startsWith('/api/')) {
    return res.status(err.status || 400).json({ error: err.message || 'Invalid JSON request payload' });
  }
  next(err);
});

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


// Initialize Gemini SDK with telemetry header (mutable so first-run onboarding can hot-reload it)
const createGeminiClient = (key?: string) => {
  const k = (key || '').trim();
  if (!k) return null;
  return new GoogleGenAI({
    apiKey: k,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });
};
let ai: GoogleGenAI | null = createGeminiClient(process.env.GEMINI_API_KEY);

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

// LAN UDP Auto-Discovery service (responds to ESP32 SSU_DISCOVER broadcasts on port 41337)
const discovery = new LanDiscoveryService(PORT, HOST);
discovery.start();

// Auto-connect to any discovered ESP32-S3 bridge on the same LAN:
// If this server isn't already receiving direct POST /api/logs pushes from the ESP32
// (e.g. a second laptop/desktop/Docker host on the same Wi-Fi), automatically pull
// http://<bridge-ip>/api/latest every 5s so telemetry appears with zero configuration.
let lastDirectPushMs = 0;
let lastAutoPulledId = "";
let lastSocState: SocState | undefined;

const settingsFile = path.resolve(process.cwd(), "data", "settings.json");

function getBatteryConfigForSoc(): { capacityAh?: number; coulombicEff?: number } {
  try {
    if (fs.existsSync(settingsFile)) {
      const s = JSON.parse(fs.readFileSync(settingsFile, "utf8")) || {};
      const capacityAh = typeof s.batteryCapacityAh === "number" && s.batteryCapacityAh > 0 ? s.batteryCapacityAh : undefined;
      const t = String(s.batteryType || "").toLowerCase();
      const coulombicEff = t.includes("lifepo4") || t.includes("lfp") ? 0.99 : t.includes("agm") || t.includes("gel") ? 0.92 : t.includes("flooded") ? 0.88 : 0.96;
      return { capacityAh, coulombicEff };
    }
  } catch { /* ignore */ }
  return {};
}

if (storage.mode === 'local') {
  try {
    const latestRow = storage.listLogs(1)[0];
    if (latestRow && typeof latestRow.batterySoC === 'number' && Number.isFinite(latestRow.batterySoC)) {
      const tsMs = Date.parse(latestRow.timestamp);
      if (Number.isFinite(tsMs)) {
        lastSocState = { soc: latestRow.batterySoC, tsMs, ...getBatteryConfigForSoc() };
      }
    }
  } catch { /* ignore */ }
}

function updateLastSocState(entry: Record<string, any>) {
  if (typeof entry.batterySoC !== 'number' || !Number.isFinite(entry.batterySoC)) return;
  const tsMs = entry.timestamp ? Date.parse(String(entry.timestamp)) : Date.now();
  if (!Number.isFinite(tsMs)) return;
  if (!lastSocState || tsMs >= lastSocState.tsMs) {
    lastSocState = { soc: entry.batterySoC, tsMs, ...getBatteryConfigForSoc() };
  }
}

if (storage.mode === 'local') {
  setInterval(async () => {
    if (Date.now() - lastDirectPushMs < 12_000) return; // already getting direct pushes
    const bridges = discovery.getDiscoveredBridges();
    if (bridges.length === 0) return;
    const bridge = bridges.find((b) => b.online) || bridges[0];
    try {
      const r = await fetch(`http://${bridge.ip}/api/latest`, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) return;
      const latest: any = await r.json();
      if (!latest || typeof latest !== 'object' || !latest.id || latest.id === lastAutoPulledId) return;
      const resSan = sanitizeIngestedLog(latest, undefined, lastSocState);
      if (resSan.action === 'keep' && resSan.entry) {
        updateLastSocState(resSan.entry);
        storage.upsertLogs([resSan.entry as any]);
        lastAutoPulledId = String(latest.id);
      }
    } catch {
      // ignore transient LAN hiccups
    }
  }, 5000);
}

// Public Health endpoint
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    mode: storageMode === 'local' ? 'local' : 'firebase',
    ts: new Date().toISOString(),
  });
});

// Auto-discovered ESP32-S3 bridges & server LAN URL (public for setup wizard/UI)
app.get("/api/discovery/bridges", (_req, res) => {
  res.json({
    serverUrl: discovery.getServerUrl(),
    lanIp: detectLanIpv4(),
    port: PORT,
    udpPort: DISCOVERY_UDP_PORT,
    bridges: discovery.getDiscoveredBridges(),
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

// Multi-inverter protocol & model profile catalog (public)
app.get("/api/inverters/catalog", (_req, res) => {
  res.json({
    protocols: PROTOCOLS,
    models: INVERTER_MODELS,
    implementedDrivers: listImplementedDrivers(),
    defaultProtocolId: DEFAULT_PROTOCOL_ID,
    defaultModelId: DEFAULT_MODEL_ID,
  });
});

// Raw wire-frame ingestion across supported inverter protocols (auto-detect or explicit protocolId)
app.post("/api/ingest/raw", requireAuth, (req, res) => {
  try {
    const { protocolId = "auto", frame, modelId } = req.body || {};
    if (typeof frame !== "string" || !frame.trim()) {
      return res.status(400).json({ error: "Missing raw inverter frame string." });
    }
    const profile = modelId ? getModelById(String(modelId)) : undefined;
    const parsed = parseRawFrame(protocolId as ProtocolId | "auto", frame, profile);
    if (!parsed) {
      return res.status(422).json({
        error: `Could not parse raw frame for protocol '${protocolId}'.`,
        supportedDrivers: listImplementedDrivers(),
      });
    }
    const id = `raw-${parsed.protocolId}-${Date.now()}-${Math.floor(Math.random() * 1e5).toString(36)}`;
    const entry = { id, ...parsed.reading };
    if (storage.mode === "local") {
      storage.upsertLogs([entry]);
    }
    res.json({ ok: true, protocolId: parsed.protocolId, log: entry });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to ingest raw inverter frame" });
  }
});

// Expected raw wire format & golden sample for a given protocol + model profile
app.get("/api/debug/expected", (req, res) => {
  try {
    const protocolId = (typeof req.query.protocolId === "string" && req.query.protocolId.trim()
      ? req.query.protocolId.trim()
      : DEFAULT_PROTOCOL_ID) as ProtocolId;
    const modelId = typeof req.query.modelId === "string" && req.query.modelId.trim()
      ? req.query.modelId.trim()
      : undefined;
    res.json({ expected: buildExpectedSpec(protocolId, modelId) });
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Invalid protocol/model query" });
  }
});

// Compare an actual raw inverter dump against expected protocol spec & model engineering ranges
app.post("/api/debug/compare", requireAuth, (req, res) => {
  try {
    const { protocolId = "auto", frame, modelId } = req.body || {};
    if (typeof frame !== "string" || !frame.trim()) {
      return res.status(400).json({ error: "Missing raw frame string to compare." });
    }
    const result = compareRawAgainstExpected(
      protocolId as ProtocolId | "auto",
      frame,
      typeof modelId === "string" ? modelId : undefined
    );
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Comparison failed" });
  }
});

// Server-side helper to fetch /api/debug/raw from a LAN ESP32 bridge (avoids browser CORS)
app.post("/api/debug/fetch-esp32", requireAuth, async (req, res) => {
  try {
    const rawHost = String(req.body?.esp32Host || "").trim();
    if (!rawHost) return res.status(400).json({ error: "Provide an ESP32 IP or URL (e.g. 192.168.1.145)." });
    const base = /^https?:\/\//i.test(rawHost) ? rawHost.replace(/\/+$/, "") : `http://${rawHost.replace(/\/+$/, "")}`;
    const r = await fetch(`${base}/api/debug/raw`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return res.status(502).json({ error: `ESP32 returned HTTP ${r.status}` });
    const data = await r.json();
    res.json({ ok: true, esp32: data });
  } catch (err: any) {
    res.status(502).json({ error: err?.message || "Could not reach ESP32 /api/debug/raw" });
  }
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
      return res.json({
        settings,
        pendingCommands: pendingInverterCommands.length,
        onboardingCompleted: Boolean(settings?.onboardingCompleted),
        hasGeminiKey: Boolean(ai),
        devDiagnostics: String(process.env.DEV_DIAGNOSTICS || "").toLowerCase() === "true",
      });
    }
  } catch {}
  res.json({
    settings: null,
    pendingCommands: pendingInverterCommands.length,
    onboardingCompleted: false,
    hasGeminiKey: Boolean(ai),
    devDiagnostics: String(process.env.DEV_DIAGNOSTICS || "").toLowerCase() === "true",
  });
});

// First-run customer onboarding: saves profile, hardware specs, weather config,
// and optionally writes GEMINI_API_KEY / GEMINI_MODEL to .env.local + hot-reloads AI client.
app.post("/api/onboarding", requireAuth, (req, res) => {
  try {
    const {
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
    } = req.body || {};

    let existing: Record<string, any> = {};
    try {
      if (fs.existsSync(settingsFile)) {
        existing = JSON.parse(fs.readFileSync(settingsFile, "utf8")) || {};
      }
    } catch {}

    const merged = {
      ...existing,
      ownerName: typeof username === "string" ? username.trim() : existing.ownerName || "",
      ownerEmail: typeof email === "string" ? email.trim() : existing.ownerEmail || "",
      inverterProtocol: typeof inverterProtocol === "string" && inverterProtocol.trim()
        ? inverterProtocol.trim()
        : (existing.inverterProtocol || DEFAULT_PROTOCOL_ID),
      inverterModelId: typeof inverterModelId === "string" && inverterModelId.trim()
        ? inverterModelId.trim()
        : (existing.inverterModelId || DEFAULT_MODEL_ID),
      inverterModel: typeof inverterModel === "string" ? inverterModel.trim() : existing.inverterModel || "PowMr LMV3K24V-H",
      maxSolarArrayWatts: Number(maxSolarArrayWatts) > 0 ? Number(maxSolarArrayWatts) : (existing.maxSolarArrayWatts || 2600),
      batteryType: batteryType || existing.batteryType || "LiFePO4",
      batteryNominalVolts: Number(batteryNominalVolts) > 0 ? Number(batteryNominalVolts) : (existing.batteryNominalVolts || 24),
      batteryCapacityAh: Number(batteryCapacityAh) >= 0 ? Number(batteryCapacityAh) : (existing.batteryCapacityAh || 100),
      utilityRate: Number(utilityRate) >= 0 ? Number(utilityRate) : (existing.utilityRate || 0.16),
      weatherProvider: weatherProvider || existing.weatherProvider || "open-meteo",
      weatherLat: Number.isFinite(Number(weatherLat)) ? Number(weatherLat) : (existing.weatherLat ?? 43.6156),
      weatherLon: Number.isFinite(Number(weatherLon)) ? Number(weatherLon) : (existing.weatherLon ?? -84.2472),
      weatherApiKey: typeof weatherApiKey === "string" ? weatherApiKey.trim() : (existing.weatherApiKey || ""),
      geminiModel: typeof geminiModel === "string" && geminiModel.trim() ? geminiModel.trim() : (existing.geminiModel || "gemini-3.5-flash-lite"),
      onboardingCompleted: true,
      onboardingCompletedAt: new Date().toISOString(),
    };

    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(merged, null, 2));
    weatherCache = null;

    // Persist GEMINI_API_KEY / GEMINI_MODEL to .env.local and hot-reload Gemini SDK
    const envLocalPath = path.resolve(process.cwd(), ".env.local");
    let envText = fs.existsSync(envLocalPath) ? fs.readFileSync(envLocalPath, "utf8") : "";
    const upsertEnv = (k: string, v: string) => {
      const re = new RegExp(`^${k}=.*$`, "m");
      if (re.test(envText)) {
        envText = envText.replace(re, `${k}=${v}`);
      } else {
        envText = (envText.endsWith("\n") || envText.length === 0 ? envText : envText + "\n") + `${k}=${v}\n`;
      }
    };

    if (typeof geminiApiKey === "string" && geminiApiKey.trim()) {
      const cleanKey = geminiApiKey.trim();
      upsertEnv("GEMINI_API_KEY", cleanKey);
      process.env.GEMINI_API_KEY = cleanKey;
      ai = createGeminiClient(cleanKey);
    }
    if (typeof geminiModel === "string" && geminiModel.trim()) {
      const cleanModel = geminiModel.trim();
      upsertEnv("GEMINI_MODEL", cleanModel);
      process.env.GEMINI_MODEL = cleanModel;
    }
    if ((typeof geminiApiKey === "string" && geminiApiKey.trim()) || (typeof geminiModel === "string" && geminiModel.trim())) {
      fs.writeFileSync(envLocalPath, envText);
    }

    res.json({ ok: true, settings: merged, hasGeminiKey: Boolean(ai) });
  } catch (err: any) {
    console.error("[onboarding] Failed:", err);
    res.status(500).json({ error: err?.message || "Failed to save onboarding settings" });
  }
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
    const tiltDeg = Number.isFinite(Number(cfg.panelTiltDeg)) ? Math.max(0, Math.min(90, Number(cfg.panelTiltDeg))) : Math.round(Math.abs(lat));
    const azimuthDeg = Number.isFinite(Number(cfg.panelAzimuthDeg)) ? Number(cfg.panelAzimuthDeg) : 0;
    const apiKey = String(cfg.weatherApiKey || "").trim();
    const cacheKey = `${provider}:${lat.toFixed(4)}:${lon.toFixed(4)}:${arrayWatts}:${tiltDeg}:${azimuthDeg}`;

    const pad2 = (n: number) => String(n).padStart(2, "0");
    const toLocalHourKey = (d: Date) =>
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}`;
    const toLocalDayKey = (d: Date) =>
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

    let rawWeather: {
      current: { tempC: number; cloudCoverPct: number; irradianceWm2: number; condition: string };
      hourly: Array<{
        iso: string;
        hrKey: string;
        hourLabel: string;
        dayKey: string;
        stepHours: number;
        tempC: number;
        cloudCoverPct: number;
        irradianceWm2: number;
        condition: string;
      }>;
    };

    if (weatherCache && weatherCache.key === cacheKey && Date.now() - weatherCache.fetchedAt < 15 * 60 * 1000) {
      rawWeather = weatherCache.payload;
    } else if (provider === "openweathermap" && apiKey) {
      const url = `https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&appid=${encodeURIComponent(apiKey)}&units=metric`;
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`OpenWeatherMap HTTP ${r.status}`);
      const owm: any = await r.json();
      const list = Array.isArray(owm?.list) ? owm.list.slice(0, 16) : [];
      const hourly = list.map((item: any) => {
        const d = new Date((item.dt || 0) * 1000);
        const hr = d.getHours();
        const clouds = Number(item.clouds?.all) || 0;
        const sunElev = Math.max(0, Math.sin(((hr - 6) / 12) * Math.PI));
        const irr = Math.round(900 * sunElev * (1 - 0.75 * Math.pow(clouds / 100, 3)));
        return {
          iso: d.toISOString(),
          hrKey: toLocalHourKey(d),
          hourLabel: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          dayKey: toLocalDayKey(d),
          stepHours: 3, // OWM /data/2.5/forecast returns 3-hour buckets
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
      // Request past_days=3 so empirical derate learning never resets at midnight,
      // and global_tilted_irradiance (POA) for seasonal tilt accuracy.
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&tilt=${tiltDeg}&azimuth=${azimuthDeg}&current=temperature_2m,cloud_cover,weather_code,shortwave_radiation,global_tilted_irradiance&hourly=temperature_2m,cloud_cover,shortwave_radiation,global_tilted_irradiance,weather_code&past_days=3&forecast_days=2&timezone=auto`;
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
      const om: any = await r.json();
      const times: string[] = Array.isArray(om?.hourly?.time) ? om.hourly.time : [];
      const temps: number[] = Array.isArray(om?.hourly?.temperature_2m) ? om.hourly.temperature_2m : [];
      const clouds: number[] = Array.isArray(om?.hourly?.cloud_cover) ? om.hourly.cloud_cover : [];
      const radsGhi: number[] = Array.isArray(om?.hourly?.shortwave_radiation) ? om.hourly.shortwave_radiation : [];
      const radsPoa: number[] = Array.isArray(om?.hourly?.global_tilted_irradiance) ? om.hourly.global_tilted_irradiance : [];
      const codes: number[] = Array.isArray(om?.hourly?.weather_code) ? om.hourly.weather_code : [];

      const hourly = times.map((t, idx) => {
        const d = new Date(t);
        const poaVal = Number(radsPoa[idx]);
        const ghiVal = Number(radsGhi[idx]);
        const irr = Number.isFinite(poaVal) && poaVal >= 0 ? poaVal : (Number.isFinite(ghiVal) ? ghiVal : 0);
        return {
          iso: t,
          hrKey: t.slice(0, 13),
          hourLabel: Number.isNaN(d.getTime()) ? t.slice(11, 16) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          dayKey: t.slice(0, 10),
          stepHours: 1,
          tempC: Number(temps[idx]) || 0,
          cloudCoverPct: Number(clouds[idx]) || 0,
          irradianceWm2: Math.max(0, Math.round(irr)),
          condition: wmoCondition(Number(codes[idx]) || 0),
        };
      });

      const curPoa = Number(om?.current?.global_tilted_irradiance);
      const curGhi = Number(om?.current?.shortwave_radiation);
      const curIrr = Number.isFinite(curPoa) && curPoa >= 0 ? curPoa : (Number.isFinite(curGhi) ? curGhi : 0);

      rawWeather = {
        current: {
          tempC: Number(om?.current?.temperature_2m) || 0,
          cloudCoverPct: Number(om?.current?.cloud_cover) || 0,
          irradianceWm2: Math.max(0, Math.round(curIrr)),
          condition: wmoCondition(Number(om?.current?.weather_code) || 0),
        },
        hourly,
      };
      weatherCache = { key: cacheKey, fetchedAt: Date.now(), payload: rawWeather };
    }

    // NOCT cell-temperature derating: T_cell = T_amb + ((45 - 20)/800) * G_POA, γ = -0.4%/°C
    const tempDerate = (tempC: number, irrWm2: number) => {
      const cellC = tempC + (25 / 800) * irrWm2;
      return Math.max(0.75, Math.min(1.12, 1 - 0.004 * (cellC - 25)));
    };

    // Self-learning PV forecast: correlate actual logged solarWatts by hour with POA irradiance (last 72h)
    const actualByHourKey = new Map<string, { sum: number; count: number }>();
    const weatherCutoffIso = new Date(Date.now() - 72 * 3_600_000).toISOString();
    const logs = storage.mode === "local"
      ? (storage.listLogsSince ? storage.listLogsSince(weatherCutoffIso) : storage.listLogs())
      : [];
    for (const l of logs) {
      if (!l?.timestamp) continue;
      const d = new Date(l.timestamp);
      if (Number.isNaN(d.getTime())) continue;
      const key = toLocalHourKey(d);
      const cur = actualByHourKey.get(key) || { sum: 0, count: 0 };
      cur.sum += Math.max(0, Number(l.solarWatts) || 0);
      cur.count += 1;
      actualByHourKey.set(key, cur);
    }

    // Learn empirical array derate factor from matched daylight hours (irradiance >= 80 W/m²)
    const ratios: number[] = [];
    for (const h of rawWeather.hourly) {
      const act = actualByHourKey.get(h.hrKey);
      if (act && act.count > 0 && h.irradianceWm2 >= 80) {
        const avgW = act.sum / act.count;
        const theoreticalW = arrayWatts * (h.irradianceWm2 / 1000) * tempDerate(h.tempC, h.irradianceWm2);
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
      const mid = Math.floor(ratios.length / 2);
      const med = ratios.length % 2 === 0 ? (ratios[mid - 1] + ratios[mid]) / 2 : ratios[mid];
      // Smoothly blend empirical median with default as more daylight hours are observed
      const weight = Math.min(0.85, ratios.length / 10);
      learnedDerate = Math.max(0.25, Math.min(1.0, defaultDerate * (1 - weight) + med * weight));
    }

    const todayKey = toLocalDayKey(new Date());
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowKey = toLocalDayKey(tomorrowDate);

    // Return today + tomorrow to the forecast chart while using past_days for calibration
    const forecastWindow = rawWeather.hourly.filter(
      (h) => h.dayKey >= todayKey
    );
    const displayHourly = (forecastWindow.length > 0 ? forecastWindow : rawWeather.hourly).map((h) => {
      const act = actualByHourKey.get(h.hrKey);
      const actualPvWatts = act && act.count > 0 ? Math.round(act.sum / act.count) : null;
      const forecastPvWatts = Math.round(
        arrayWatts * (h.irradianceWm2 / 1000) * tempDerate(h.tempC, h.irradianceWm2) * learnedDerate
      );
      return { ...h, actualPvWatts, forecastPvWatts };
    });

    const sumKwh = (day: string) =>
      Math.round(
        (displayHourly
          .filter((h) => h.dayKey === day)
          .reduce((s, h) => s + h.forecastPvWatts * (h.stepHours || 1), 0) /
          1000) *
          100
      ) / 100;

    res.json({
      enabled: true,
      provider,
      lat,
      lon,
      arrayWatts,
      tiltDeg,
      current: rawWeather.current,
      learnedDeratePct: Math.round(learnedDerate * 100),
      learnedHours: ratios.length,
      todayForecastKwh: sumKwh(todayKey),
      tomorrowForecastKwh: sumKwh(tomorrowKey),
      hourly: displayHourly,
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
      const allFlag = req.query.all === '1' || req.query.all === 'true';
      const rawMax = req.query.maxPoints ? parseInt(req.query.maxPoints as string, 10) : NaN;
      const maxPoints = Number.isFinite(rawMax) && rawMax > 0
        ? rawMax
        : (!limit && !allFlag ? 4000 : undefined);

      let logs = storage.listLogs(limit);

      // Keep the newest 200 raw readings intact and LTTB-downsample older history
      // so peaks/sags stay visible while keeping payloads fast.
      if (maxPoints && maxPoints > 200 && logs.length > maxPoints) {
        const newestRaw = logs.slice(0, 200);
        const olderAsc = logs.slice(200).reverse();
        const budget = maxPoints - 200;
        const sampledOlder = lttbDownsample(
          olderAsc,
          budget,
          (l, idx) => {
            const t = Date.parse(l.timestamp);
            return Number.isFinite(t) ? t : idx;
          },
          (l) => (Number(l.solarWatts) || 0) + (Number(l.inverterWatts) || 0)
        ).reverse();
        logs = [...newestRaw, ...sampledOlder];
      }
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
      lastDirectPushMs = Date.now();
      // Auto-tag incoming logs with cached Open-Meteo weather condition if omitted/unknown
      const cachedCond = weatherCache?.payload?.current?.condition?.toLowerCase() || '';
      const mappedWeather =
        cachedCond.includes('clear') ? 'sunny' :
        cachedCond.includes('partly') ? 'cloudy' :
        cachedCond.includes('overcast') || cachedCond.includes('fog') || cachedCond.includes('cloud') ? 'overcast' :
        cachedCond.includes('rain') || cachedCond.includes('snow') || cachedCond.includes('thunder') ? 'rainy' :
        undefined;

      const enriched: any[] = [];
      let dropped = 0;
      for (const l of logs) {
        const resSan = sanitizeIngestedLog(l, mappedWeather, lastSocState);
        if (resSan.action === 'drop' || !resSan.entry) {
          dropped++;
        } else {
          updateLastSocState(resSan.entry);
          enriched.push(resSan.entry);
        }
      }
      if (enriched.length > 0) {
        storage.upsertLogs(enriched);
      }
      return res.json({ ok: true, count: enriched.length, dropped });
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

// Shared helpers for AI Diagnostics & Q&A endpoints
function loadHardwareProfile(systemCapacityW?: number) {
  let savedSettings: Record<string, any> = {};
  try {
    if (fs.existsSync(settingsFile)) {
      savedSettings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) || {};
    }
  } catch {}
  const effectiveCapacityW =
    typeof savedSettings.maxSolarArrayWatts === "number" && savedSettings.maxSolarArrayWatts > 0
      ? savedSettings.maxSolarArrayWatts
      : typeof systemCapacityW === "number" && systemCapacityW > 0
      ? systemCapacityW
      : 4000;
  const batteryProfile = savedSettings.batteryNominalVolts
    ? `${savedSettings.batteryNominalVolts}V ${savedSettings.batteryType || "Battery"}${savedSettings.batteryCapacityAh > 0 ? ` (${savedSettings.batteryCapacityAh} Ah)` : ""}`
    : "Unknown";
  const ownerGreeting = savedSettings.ownerName ? `Prepared for: ${savedSettings.ownerName}\n` : "";
  const activeModelProfile = getModelById(savedSettings.inverterModelId);
  const activeProtocolDef = getProtocolById(savedSettings.inverterProtocol || activeModelProfile.protocolId);
  const inverterLabel = savedSettings.inverterModel || activeModelProfile.displayName;
  return {
    savedSettings,
    effectiveCapacityW,
    batteryProfile,
    ownerGreeting,
    activeModelProfile,
    activeProtocolDef,
    inverterLabel,
  };
}

const RANGE_MS_MAP: Record<string, number> = {
  '1H': 60 * 60 * 1000,
  '6H': 6 * 60 * 60 * 1000,
  '24H': 24 * 60 * 60 * 1000,
  '7D': 7 * 24 * 60 * 60 * 1000,
};

function loadLogsForRange(range: string, bodyLogs?: any[]): any[] {
  if (storage.mode === 'local') {
    const windowMs = RANGE_MS_MAP[String(range).toUpperCase()];
    if (windowMs && storage.listLogsSince) {
      const newest = storage.listLogs(1);
      if (newest.length === 0) return [];
      const latestTs = new Date(newest[0].timestamp).getTime();
      if (Number.isFinite(latestTs)) {
        const cutoffIso = new Date(latestTs - windowMs).toISOString();
        const sliced = storage.listLogsSince(cutoffIso);
        if (sliced.length > 0) return sliced;
      }
    }
    return storage.listLogs().reverse();
  }
  if (!Array.isArray(bodyLogs) || bodyLogs.length === 0) return [];
  return [...bodyLogs].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
}

function buildTelemetryContext(allLogs: any[], range: string) {
  const windowMs = RANGE_MS_MAP[String(range).toUpperCase()];
  let logs = allLogs;
  if (windowMs && allLogs.length > 0) {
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
    "date,time,mode,soc%,battV,battA,battFlow,pvV,pvA,pvW,acV,acA,acW,mainsW,eff%,lossW,tempC",
    ...recentLogs.map((l: any) => {
      const d = new Date(l.timestamp);
      const dt = d.toLocaleDateString([], { month: 'short', day: '2-digit' });
      const tm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const ex = (l.extra && typeof l.extra === 'object') ? l.extra : {};
      const opMode = typeof ex.mode === 'string' && ex.mode.trim()
        ? ex.mode.trim()
        : (ex.mainsBypass ? "MAINS BYPASS" : (l.systemMode || "hybrid"));
      const battFlow = typeof ex.batteryFlowState === 'string' ? ex.batteryFlowState : "";
      const mainsW = ex.mainsWatts !== undefined && ex.mainsWatts !== null
        ? ex.mainsWatts
        : (ex.mainsBypass ? l.inverterWatts : "");
      const soc = l.batterySoC !== undefined ? l.batterySoC : "";
      const bv = l.batteryVolts !== undefined ? l.batteryVolts : "";
      const ba = l.batteryAmps !== undefined ? l.batteryAmps : "";
      return `${dt},${tm},${opMode},${soc},${bv},${ba},${battFlow},${l.solarVolts},${l.solarAmps},${l.solarWatts},${l.inverterVolts},${l.inverterAmps},${l.inverterWatts},${mainsW},${l.efficiency},${l.lossWatts},${l.panelTemp ?? ""}`;
    }),
  ].join("\n");

  const totalInputW = logs.reduce((sum, l) => sum + (Number(l.solarWatts) || 0), 0);
  const totalOutputW = logs.reduce((sum, l) => sum + (Number(l.inverterWatts) || 0), 0);
  const activeEffLogs = logs.filter((l: any) => {
    const e = Number(l.efficiency);
    const acW = Number(l.inverterWatts) || 0;
    return Number.isFinite(e) && e > 0 && e <= 98 && acW >= 18;
  });
  // Energy-weighted efficiency across active inverting rows: Σ(acW) / Σ(acW + lossW)
  const activeAcSum = activeEffLogs.reduce((sum, l: any) => sum + Math.max(0, Number(l.inverterWatts) || 0), 0);
  const activeInSum = activeEffLogs.reduce((sum, l: any) => {
    const ac = Math.max(0, Number(l.inverterWatts) || 0);
    const loss = Math.max(0, Number(l.lossWatts) || 0);
    return sum + ac + loss;
  }, 0);
  const avgEff =
    activeInSum > 0
      ? Math.min(98, (activeAcSum / activeInSum) * 100)
      : activeEffLogs.length > 0
      ? activeEffLogs.reduce((sum, l: any) => sum + Number(l.efficiency), 0) / activeEffLogs.length
      : 0;
  let peakDC = 0;
  let peakAC = 0;
  for (const l of logs) {
    const s = Number(l.solarWatts) || 0;
    const i = Number(l.inverterWatts) || 0;
    if (s > peakDC) peakDC = s;
    if (i > peakAC) peakAC = i;
  }
  const avgLoss = logs.length > 0
    ? logs.reduce((sum, l) => sum + (Number(l.lossWatts) || 0), 0) / logs.length
    : 0;

  const weatherCounts = logs.reduce((acc: any, l) => {
    const w = String(l.weather || '').toLowerCase();
    if (w && w !== 'unknown') {
      acc[w] = (acc[w] || 0) + 1;
    }
    return acc;
  }, {});
  const weatherSummary =
    Object.keys(weatherCounts).length > 0
      ? JSON.stringify(weatherCounts)
      : weatherCache?.payload?.current
      ? `Live sky: ${weatherCache.payload.current.condition} (${weatherCache.payload.current.cloudCoverPct}% clouds, ${weatherCache.payload.current.irradianceWm2} W/m²)`
      : "Not logged on historical rows";

  const modeCounts = logs.reduce((acc: any, l) => {
    const ex = (l.extra && typeof l.extra === 'object') ? l.extra : {};
    const mode = typeof ex.mode === 'string' && ex.mode.trim()
      ? ex.mode.trim()
      : (ex.mainsBypass ? 'MAINS BYPASS' : (l.systemMode || 'grid-tied'));
    acc[mode] = (acc[mode] || 0) + 1;
    return acc;
  }, {});

  const batteryLogs = logs.filter(l => l.batterySoC !== undefined);
  const avgBatterySoC = batteryLogs.length > 0
    ? (batteryLogs.reduce((sum, l) => sum + (l.batterySoC || 0), 0) / batteryLogs.length).toFixed(1) + "%"
    : "N/A";

  return {
    logs,
    recentLogs,
    summaryCsv,
    totalInputW,
    totalOutputW,
    avgEff,
    peakDC,
    peakAC,
    avgLoss,
    weatherSummary,
    modeCounts,
    avgBatterySoC,
  };
}

async function runGeminiWithFallback(
  contents: string,
  systemInstruction: string,
  logContext: string,
  temperature = 0.5
): Promise<{ text: string; usedModel: string }> {
  if (!ai) {
    throw new Error("Gemini API Key is not configured. Please add your GEMINI_API_KEY in the Secrets panel.");
  }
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
      console.log(`[AI] Running ${modelName} (${logContext})...`);
      const callPromise = ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction,
          temperature,
        },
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
  return {
    text: response.text || "",
    usedModel,
  };
}

// AI analysis endpoint using Gemini
app.post("/api/analyze-performance", requireAuth, async (req, res) => {
  try {
    const { logs: bodyLogs, systemCapacityW, range = 'ALL' } = req.body || {};

    if (!ai) {
      return res.status(400).json({ 
        error: "Gemini API Key is not configured. Please add your GEMINI_API_KEY in the Secrets panel." 
      });
    }

    // In local SQLite mode, query only the requested time window directly on the server
    // instead of loading the entire database or forcing the browser to upload megabytes of JSON.
    const allLogs = loadLogsForRange(range, bodyLogs);

    if (allLogs.length === 0) {
      return res.status(400).json({ error: "No log records provided for performance analysis." });
    }

    const {
      logs,
      recentLogs,
      summaryCsv,
      totalInputW,
      totalOutputW,
      avgEff,
      peakDC,
      peakAC,
      avgLoss,
      weatherSummary,
      modeCounts,
      avgBatterySoC,
    } = buildTelemetryContext(allLogs, range);

    const {
      effectiveCapacityW,
      batteryProfile,
      ownerGreeting,
      activeModelProfile,
      activeProtocolDef,
      inverterLabel,
    } = loadHardwareProfile(systemCapacityW);

    const isDevDiagnostics = String(process.env.DEV_DIAGNOSTICS || "").toLowerCase() === "true";

    // Pre-scan 100% of the selected window for telemetry/firmware anomalies (used in Dev Debug mode)
    let gapCount = 0;
    let zeroInvVCount = 0;
    let impossibleEffCount = 0;
    let zeroBattAWhileInverting = 0;
    let modeTransitions = 0;
    let prevTsScan: number | null = null;
    let prevModeScan: string | null = null;
    for (const l of logs as any[]) {
      const ts = new Date(l.timestamp).getTime();
      if (prevTsScan !== null && Number.isFinite(ts) && (ts - prevTsScan) > 90_000) gapCount++;
      if (Number.isFinite(ts)) prevTsScan = ts;
      const ex = l.extra || {};
      const m = typeof ex.mode === "string" ? ex.mode : (ex.mainsBypass ? "MAINS BYPASS" : "INVERTER / BATTERY");
      if (prevModeScan && m !== prevModeScan) modeTransitions++;
      prevModeScan = m;
      if ((Number(l.inverterWatts) || 0) === 0 && (Number(l.inverterVolts) || 0) === 0 && (Number(l.solarWatts) || 0) > 10) zeroInvVCount++;
      if ((Number(l.efficiency) || 0) > 98) impossibleEffCount++;
      if (!ex.mainsBypass && (Number(l.inverterWatts) || 0) > 20 && (Number(l.solarWatts) || 0) < (Number(l.inverterWatts) || 0) * 0.5 && Math.abs(Number(l.batteryAmps) || 0) < 0.2) zeroBattAWhileInverting++;
    }

    const systemInstruction = isDevDiagnostics
      ? "You are Sunny Side Up's AI diagnostic engine running in DUAL MODE on a local development box. First, output the exact polished, customer-friendly Production Report that a paying homeowner ($75 plug-and-play hardware customer) would receive from these live metrics. Then, clearly separated below a horizontal rule, output a concise Developer Debug Audit inspecting the exact same data and customer report for firmware/Modbus/metric anomalies and code mitigations."
      : "You are Sunny Side Up, a smart AI diagnostic engineer for solar energy systems and grid-tie/hybrid inverters. Write a clear, reassuring, actionable report for a homeowner monitoring their solar & battery system.";

    const devAppendSection = isDevDiagnostics
      ? `

---

## 🧪 DEV BOX ONLY — Telemetry & Metric Integrity Debug Audit
*(This section is hidden in production builds and only appears when \`DEV_DIAGNOSTICS=true\`.)*

Pre-scanned Window Anomaly Counters (across all ${logs.length} records):
- Telemetry disconnect gaps (>90s): ${gapCount}
- Rows with PV active but AC Volts/Watts = 0 (possible 0x0210 read drop): ${zeroInvVCount}
- Rows with efficiency > 98% (physically impossible / unmetered DC input): ${impossibleEffCount}
- Rows with batteryAmps ~0A while actively inverting (0x0102 discharge blind spot): ${zeroBattAWhileInverting}
- Mode transitions (Bypass <-> Inverter): ${modeTransitions}

In this Dev-Only section:
1. Audit the raw metrics AND the customer report you just wrote above—call out any numbers that could confuse or mislead a paying customer.
2. Separate **likely firmware/Modbus/software bugs** from **real electrical/solar/battery issues**.
3. List concrete **code, Modbus register (0x0100/0x0210/0x0220), or UI filtering fixes/mitigations**.
`
      : "";

    const prompt = `
${ownerGreeting}Analyze the following solar installation telemetry. The system has a rated DC solar array capacity of ${effectiveCapacityW} Watts, a ${batteryProfile} battery bank, and inverter ${inverterLabel} (protocol: ${activeProtocolDef.shortName}, rated AC output: ${activeModelProfile.ratedAcWatts}W).

Aggregated Metrics:
- Total Log Entries: ${logs.length}
- Average DC Solar Power Input: ${(totalInputW / logs.length).toFixed(1)} W
- Average AC Inverter Power Output: ${(totalOutputW / logs.length).toFixed(1)} W
- Calculated Average Inverter Efficiency: ${avgEff.toFixed(1)}%
- Peak Solar Array DC Power: ${peakDC} W
- Peak Inverter AC Power Output: ${peakAC} W
- Average System Power Loss: ${avgLoss.toFixed(1)} W
- Weather conditions recorded: ${weatherSummary}
- System modes recorded: ${JSON.stringify(modeCounts)}
- Average Battery State of Charge (SoC): ${avgBatterySoC}

Telemetry Conventions (ground truth — do NOT flag these as bugs):
- battA: positive (+) = discharging, negative (-) = charging (normal internal convention).
- Calculated Average Inverter Efficiency (${avgEff.toFixed(1)}%) is ALREADY energy-weighted over active non-bypass inverting intervals only (MAINS BYPASS rows have eff=0 and are excluded).
- pvV > 5V with pvA = 0 and pvW = 0 is normal dawn/dusk/overcast open-circuit voltage (Standby Voc), not a firmware calculation bug.

Detailed Log Entries (evenly sampled CSV across window ${range}):
${summaryCsv}

First, produce the **Production Customer Report** in clean Markdown with these 4 sections (written for a real homeowner who bought Sunny Side Up — zero internal Modbus hex addresses or dev jargon in sections 1–4):

### 1. 📊 System Performance Executive Summary
High-level summary of overall solar & inverter health, generation patterns, and mode behavior.

### 2. ⚡ Inverter Efficiency & Mode Diagnostic
Explain the conversion efficiency (${avgEff.toFixed(1)}%) relative to a typical 24V/48V hybrid inverter (85%–93% depending on load), thermal performance, and load headroom.

### 3. 🔍 Batteries, Grid & Bottlenecks
Highlight battery health/voltage behavior, shading or weather impacts, and any grid stability notes based strictly on the logged data.

### 4. 💡 Actionable Optimization Recommendations
Provide 3–4 practical, homeowner-friendly recommendations to maximize solar harvest and protect battery life.
${devAppendSection}
Keep your language clear, accurate, and grounded in the actual numbers. Do not use generic placeholders.
    `;

    const { text } = await runGeminiWithFallback(
      prompt,
      systemInstruction,
      `report on ${logs.length} records, range=${range}, sampled=${recentLogs.length}`
    );

    res.json({
      timestamp: new Date().toISOString(),
      report: text || "No analysis generated. Please check your data and try again."
    });

  } catch (err: any) {
    console.error("Gemini API Error:", err);
    res.status(500).json({ error: err.message || "Failed to generate AI performance report." });
  }
});

// Interactive AI Q&A endpoint (supports follow-up conversation + optional telemetry logs)
app.post("/api/ask-diagnostics", requireAuth, async (req, res) => {
  try {
    const {
      question,
      includeTelemetry = true,
      range = '24H',
      logs: bodyLogs,
      systemCapacityW,
      history,
      priorReport,
    } = req.body || {};

    if (!ai) {
      return res.status(400).json({
        error: "Gemini API Key is not configured. Please add your GEMINI_API_KEY in the Secrets panel."
      });
    }

    const cleanQuestion = typeof question === "string" ? question.trim() : "";
    if (!cleanQuestion) {
      return res.status(400).json({ error: "Please enter a question to ask the AI model." });
    }
    if (cleanQuestion.length > 2000) {
      return res.status(400).json({ error: "Question is too long (max 2000 characters)." });
    }

    const {
      effectiveCapacityW,
      batteryProfile,
      ownerGreeting,
      activeModelProfile,
      activeProtocolDef,
      inverterLabel,
    } = loadHardwareProfile(systemCapacityW);

    let telemetryBlock = "";
    let telemetryCount = 0;
    let sampledCount = 0;
    const shouldIncludeTelemetry = Boolean(includeTelemetry);

    if (shouldIncludeTelemetry) {
      const allLogs = loadLogsForRange(range, bodyLogs);

      if (allLogs.length > 0) {
        const ctx = buildTelemetryContext(allLogs, range);
        telemetryCount = ctx.logs.length;
        sampledCount = ctx.recentLogs.length;
        telemetryBlock = `
Telemetry Context (window: ${range}, ${ctx.logs.length} total records, ${ctx.recentLogs.length} evenly sampled):
- Average DC Solar Power Input: ${(ctx.totalInputW / ctx.logs.length).toFixed(1)} W
- Average AC Inverter Power Output: ${(ctx.totalOutputW / ctx.logs.length).toFixed(1)} W
- Calculated Average Inverter Efficiency: ${ctx.avgEff.toFixed(1)}%
- Peak Solar Array DC Power: ${ctx.peakDC} W
- Peak Inverter AC Power Output: ${ctx.peakAC} W
- Average System Power Loss: ${ctx.avgLoss.toFixed(1)} W
- Weather conditions recorded: ${ctx.weatherSummary}
- System modes recorded: ${JSON.stringify(ctx.modeCounts)}
- Average Battery State of Charge (SoC): ${ctx.avgBatterySoC}

Sampled CSV (${range}):
${ctx.summaryCsv}
`;
      } else {
        telemetryBlock = `\nTelemetry Context: User opted to include telemetry logs, but no log records exist yet.\n`;
      }

      if (typeof priorReport === "string" && priorReport.trim()) {
        const clippedReport = priorReport.trim().slice(0, 4000);
        telemetryBlock += `\nLatest Diagnostic Report (for follow-up reference):\n${clippedReport}\n`;
      }
    }

    const safeHistory = Array.isArray(history)
      ? history
          .filter(
            (m: any) =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string" &&
              m.content.trim().length > 0
          )
          .slice(-10)
      : [];

    const historyBlock =
      safeHistory.length > 0
        ? `\nRecent Conversation History:\n${safeHistory
            .map((m: any) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.trim().slice(0, 1500)}`)
            .join("\n\n")}\n`
        : "";

    const systemInstruction =
      "You are Sunny Side Up, a sharp, practical AI solar & inverter diagnostic engineer. Answer the user's question directly and concisely in clean Markdown. When telemetry logs are provided, ground your answer in the actual numbers, timestamps, and modes from the logs and call out exact figures rather than guessing. When telemetry logs are NOT provided, answer using solar/inverter engineering knowledge tailored to their configured hardware profile, and never invent live readings.";

    const prompt = `
${ownerGreeting}Configured Hardware Profile:
- Solar Array Capacity: ${effectiveCapacityW} W
- Battery Bank: ${batteryProfile}
- Inverter: ${inverterLabel} (protocol: ${activeProtocolDef.shortName}, rated AC output: ${activeModelProfile.ratedAcWatts} W)
${telemetryBlock}${historyBlock}
Current User Question:
${cleanQuestion}
    `.trim();

    const { text, usedModel } = await runGeminiWithFallback(
      prompt,
      systemInstruction,
      `ask includeTelemetry=${shouldIncludeTelemetry} range=${range} records=${telemetryCount} sampled=${sampledCount} history=${safeHistory.length}`
    );

    res.json({
      timestamp: new Date().toISOString(),
      answer: text || "No response generated. Please try rephrasing your question.",
      model: usedModel,
      includedTelemetry: shouldIncludeTelemetry && telemetryCount > 0,
      telemetryCount,
      range,
    });
  } catch (err: any) {
    console.error("Gemini Q&A Error:", err);
    res.status(500).json({ error: err.message || "Failed to get answer from AI model." });
  }
});

// Vite middleware setup or production static files serving
async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production") {
    console.log("Starting server in DEVELOPMENT mode with Vite Middleware...");
    const { createServer: createViteServer } = await import("vite"); // dev-only: never loaded in production bundles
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
    // Resolve the built frontend: explicit STATIC_DIR, else the folder this bundle lives in (works when the
    // Tauri .deb/AppImage launches us with cwd = app-data dir), else ./dist relative to the cwd.
    const distCandidates = [
      process.env.STATIC_DIR,
      typeof __dirname !== 'undefined' ? __dirname : undefined,
      path.join(process.cwd(), 'dist'),
    ].filter(Boolean) as string[];
    const distPath = distCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || path.join(process.cwd(), 'dist');
    console.log(`[static] serving frontend from ${distPath}`);
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found' });
    });
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Solar Logger Server running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (mode: ${storageMode})`);
  });

  // Periodic SQLite history compaction: keep raw 5s readings for 72h, roll older data into 5-min averages
  if (storage.mode === 'local' && typeof storage.rollupOldLogs === 'function') {
    const runRollup = () => {
      try {
        const res = storage.rollupOldLogs!(72, 5);
        if (res.compacted > 0) {
          console.log(`[storage] Rolled up ${res.compacted} old rows (>72h) into ${res.buckets} 5-min buckets.`);
        }
      } catch (err) {
        console.warn('[storage] Rollup skipped:', err);
      }
    };
    setTimeout(runRollup, 15_000);
    setInterval(runRollup, 6 * 60 * 60 * 1000);
  }
}

startServer();
