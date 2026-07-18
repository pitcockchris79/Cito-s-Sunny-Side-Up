import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { createStorage, type LogEntry } from "./server/storage.js";
import {
  buildSource,
  InverterPoller,
  pollerConfigFromEnv,
} from "./server/poller.js";
import { efficiency as calcEff, lossWatts as calcLoss } from "./src/lib/metrics.js";

dotenv.config();

const app = express();

// --- Server config (env-driven, secure-by-default) ---
const PORT = parseInt(process.env.PORT || '3100', 10);
const API_TOKEN = process.env.API_TOKEN || '';
const STORAGE_MODE = (process.env.STORAGE_MODE || 'firebase').toLowerCase();
// If API_TOKEN is unset, default-bind to loopback so the unauthenticated server
// is at least reachable only from this machine. Setting API_TOKEN implies the
// operator chose LAN exposure with token-based auth, so HOST defaults to 0.0.0.0.
const HOST = process.env.HOST || (API_TOKEN ? '0.0.0.0' : '127.0.0.1');

if (API_TOKEN) {
  console.log(`[auth] API_TOKEN set; /api/* (except /api/health + /api/bootstrap) requires Bearer token`);
} else {
  console.warn(`[auth] API_TOKEN UNSET; binding to ${HOST} and accepting unauthenticated /api/*. Set API_TOKEN in .env before any LAN/Tailnet exposure.`);
}
console.log(`[config] PORT=${PORT} HOST=${HOST} STORAGE_MODE=${STORAGE_MODE}`);

app.use(express.json({ limit: '1mb' }));

// --- CORS ---
// The Tauri webview loads the dashboard from `tauri://` or `asset://` and
// fetches /api/* from this server, which is a different origin. We allow
// the Tauri custom-protocol origins plus any localhost/loopback (for browser
// dev on the same host) plus Tailscale addresses (for the phone / remote
// dashboard). This is intentionally permissive on the host check because the
// server is designed to run on a private tailnet — gate exposure with
// `API_TOKEN` + `HOST` (not CORS) when you actually want public internet.
app.use((req, res, next) => {
  const origin = req.headers.origin as string | undefined;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- Public discovery endpoints (no auth) ---
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: STORAGE_MODE, ts: new Date().toISOString() });
});
app.get('/api/bootstrap', (_req, res) => {
  res.json({
    mode: STORAGE_MODE,
    apiBase: '',
    requiresToken: !!API_TOKEN,
    version: '0.2.0',
  });
});

// --- Bearer-token middleware (opt-in, scoped to /api/*) ---
const requireAuth = (req: any, res: any, next: any) => {
  if (!API_TOKEN) return next();
  const auth = req.get('Authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/);
  if (!m || m[1] !== API_TOKEN) {
    return res.status(401).json({ error: 'invalid or missing bearer token' });
  }
  next();
};

// Public poller status (operator-visibility, no secrets).
app.get('/api/poller/status', (_req, res) => {
  if (!inverterPoller) return res.json({ enabled: false, running: false });
  res.json({ enabled: true, ...inverterPoller.status() });
});

// Scope auth to /api/* only — the SPA HTML and static assets must stay
// reachable so the frontend can boot, fetch /api/bootstrap, then send
// Bearer headers on subsequent /api/* calls.
app.use('/api', requireAuth);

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
        // Derived fields use the same pure functions as the frontend so
        // server-seeded and manually-entered logs are bit-for-bit consistent.
        efficiency: calcEff({ solarWatts, inverterWatts }),
        lossWatts: calcLoss({ solarWatts, inverterWatts }),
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

// Seed endpoint
app.get("/api/seed-logs", (req, res) => {
  try {
    const seedData = generateSeedData();
    res.json({ logs: seedData });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to generate seed logs." });
  }
});

// --- Storage-backed logs (only registered in STORAGE_MODE=local) ---
const storage = createStorage({ mode: STORAGE_MODE, sqlitePath: process.env.SQLITE_PATH });
if (STORAGE_MODE === 'local') {
  const dbFile = process.env.SQLITE_PATH || path.join(process.cwd(), 'data', 'sunny.db');
  console.log(`[storage] SQLite at ${dbFile}`);

  app.get('/api/logs', (req, res) => {
    try {
      // ?limit=N trims the response to the newest N rows. Real-time pollers
      // hit this with limit=1 every couple seconds — keeps the wire tiny
      // even after months of accumulated telemetry.
      const rawLimit = req.query.limit;
      const limit = rawLimit != null ? Math.max(0, parseInt(String(rawLimit), 10) || 0) : undefined;
      const logs = storage.listLogs(limit && limit > 0 ? limit : undefined);
      res.json({ logs, mode: 'local' });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'failed to list logs' });
    }
  });

  // Lightweight "give me the latest" alias for pollers.
  app.get('/api/logs/latest', (_req, res) => {
    try {
      const [latest] = storage.listLogs(1);
      if (!latest) return res.status(404).json({ error: 'no logs yet' });
      res.json({ log: latest });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'failed to fetch latest log' });
    }
  });

  app.post('/api/logs', (req, res) => {
    try {
      const body = req.body;
      if (!body || !Array.isArray(body.logs)) {
        return res.status(400).json({ error: 'expected { logs: LogEntry[] }' });
      }
      storage.upsertLogs(body.logs as LogEntry[]);
      res.json({ ok: true, count: body.logs.length });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'failed to upsert logs' });
    }
  });

  app.delete('/api/logs/:id', (req, res) => {
    try {
      storage.deleteLog(req.params.id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'failed to delete log' });
    }
  });

  app.delete('/api/logs', (_req, res) => {
    try {
      storage.deleteAllLogs();
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'failed to clear logs' });
    }
  });
} else {
  // In firebase mode the frontend talks to Firestore directly. These endpoints
  // return 501 with a clear message instead of pretending they exist.
  const notImpl = (_req: any, res: any) => res.status(501).json({
    error: 'STORAGE_MODE=firebase; logs are managed by Firestore on the client. Set STORAGE_MODE=local to use server-side SQLite.',
  });
  app.get('/api/logs', notImpl);
  app.post('/api/logs', notImpl);
  app.delete('/api/logs', notImpl);
  app.delete('/api/logs/:id', notImpl);
}

// --- Inverter poller (only when STORAGE_MODE=local + POLLER_ENABLED=true) ---
const POLLER_CONFIG = pollerConfigFromEnv();
let inverterPoller: InverterPoller | null = null;

if (POLLER_CONFIG.enabled) {
  if (STORAGE_MODE !== 'local') {
    console.warn('[poller] POLLER_ENABLED=true ignored: requires STORAGE_MODE=local (no server-side storage adapter in firebase mode).');
  } else {
    try {
      const source = buildSource(POLLER_CONFIG);
      inverterPoller = new InverterPoller(source, storage as any, POLLER_CONFIG.intervalMs);
      inverterPoller.start();
      console.log(`[poller] started: source=${source.name} interval=${POLLER_CONFIG.intervalMs}ms`);
      if (source.name === 'http') console.log(`[poller] http target: ${POLLER_CONFIG.url}`);
    } catch (e: any) {
      console.error('[poller] failed to start:', e?.message);
    }
  }
}

app.post('/api/poller/tick', async (_req, res) => {
  if (!inverterPoller) return res.status(503).json({ error: 'poller not running' });
  const result = await inverterPoller.tickOnce();
  res.json(result);
});

// AI analysis endpoint using Gemini
app.post("/api/analyze-performance", async (req, res) => {
  try {
    const { logs, systemCapacityW } = req.body;

    if (!ai) {
      return res.status(400).json({ 
        error: "Gemini API Key is not configured. Please add your GEMINI_API_KEY in the Secrets panel." 
      });
    }

    if (!logs || !Array.isArray(logs) || logs.length === 0) {
      return res.status(400).json({ error: "No log records provided for performance analysis." });
    }

    // Format logs into a dense summary for Gemini to save tokens and optimize latency
    const recentLogs = logs.slice(-50); // Analyze up to 50 logs
    const summaryData = recentLogs.map(l => ({
      time: new Date(l.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      date: new Date(l.timestamp).toLocaleDateString([], { month: 'short', day: '2-digit' }),
      mode: l.systemMode || "grid-tied",
      battSoC: l.batterySoC !== undefined ? `${l.batterySoC}%` : "N/A",
      dc_V: l.solarVolts,
      dc_A: l.solarAmps,
      dc_W: l.solarWatts,
      ac_V: l.inverterVolts,
      ac_A: l.inverterAmps,
      ac_W: l.inverterWatts,
      eff: l.efficiency,
      loss: l.lossWatts,
      temp: l.panelTemp,
      weather: l.weather,
      notes: l.notes || ""
    }));

    // Calculate aggregated metrics for the AI prompt
    const totalInputW = logs.reduce((sum, l) => sum + l.solarWatts, 0);
    const totalOutputW = logs.reduce((sum, l) => sum + l.inverterWatts, 0);
    const avgEff = logs.reduce((sum, l) => sum + l.efficiency, 0) / logs.length;
    const peakDC = Math.max(...logs.map(l => l.solarWatts));
    const peakAC = Math.max(...logs.map(l => l.inverterWatts));
    const avgLoss = logs.reduce((sum, l) => sum + l.lossWatts, 0) / logs.length;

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

    const prompt = `
You are an expert solar power engineer, inverter hardware diagnostic tool, and system consultant.
Analyze the following solar installation logs. The system has an estimated DC solar capacity of ${systemCapacityW || 4000} Watts.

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

Detailed Log Entries (recent samples):
${JSON.stringify(summaryData, null, 2)}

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

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        systemInstruction: "You are Sunny Side Up, a smart AI diagnostic engineer for solar energy systems and grid-tie/hybrid inverters.",
        temperature: 0.7,
      }
    });

    res.json({
      timestamp: new Date().toISOString(),
      report: response.text || "No analysis generated. Please check your data and try again."
    });

  } catch (err: any) {
    console.error("Gemini API Error:", err);
    res.status(500).json({ error: err.message || "Failed to generate AI performance report." });
  }
});

// Vite middleware setup or production static files serving
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    console.log("Starting server in DEVELOPMENT mode with Vite Middleware...");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Starting server in PRODUCTION mode...");
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Solar Logger Server running on http://${HOST}:${PORT}/  (storage=${STORAGE_MODE})`);
  });

  // Graceful shutdown: stop the poller if it's running.
  const shutdown = () => {
    if (inverterPoller) {
      inverterPoller.stop();
      console.log('[poller] stopped');
    }
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
