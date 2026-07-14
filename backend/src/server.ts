/**
 * server.ts — Sunny Side Up backend entrypoint.
 *
 * Boots the Express app, wires the DB + auth + AI + SSE poller, and
 * (in production) serves the built frontend out of ../dist.
 *
 * Run with:  tsx watch src/server.ts   (dev)
 *            node dist/server.js       (prod, after tsc)
 */

import express, { type Express } from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "node:path";
import fs from "node:fs";
import url from "node:url";

import { Db } from "./db.js";
import { Auth } from "./auth.js";
import { AiClient } from "./ai.js";
import { startTelemetryPoller } from "./sse.js";
import { logger } from "./logger.js";
import { errorHandler, notFound } from "./httpError.js";

import { authRouter } from "./routes/auth.js";
import { telemetryRouter } from "./routes/telemetry.js";
import { invertersRouter } from "./routes/inverters.js";
import { statsRouter } from "./routes/stats.js";
import { aiRouter } from "./routes/ai.js";
import { streamRouter } from "./routes/stream.js";
import { healthRouter } from "./routes/health.js";

// ---------------------------------------------------------------------------
// Env loading: backend/.env.local, falling back to backend/.env.
// ---------------------------------------------------------------------------

const __filename = url.fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(BACKEND_ROOT, ".env.local") });
dotenv.config({ path: path.join(BACKEND_ROOT, ".env") });

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

const PORT = Number(process.env.PORT ?? 3000);
const BIND_HOST = process.env.BIND_HOST ?? "0.0.0.0";
const NODE_ENV = process.env.NODE_ENV ?? "development";
const DB_FILE = process.env.DB_FILE ?? path.join(BACKEND_ROOT, "data", "sunny.db");
const ENV_PATH = process.env.ENV_PATH ?? path.join(BACKEND_ROOT, ".env.local");

async function main() {
  ensureSecrets();
  const db = new Db(DB_FILE);
  const auth = new Auth(db, ENV_PATH);
  const ai = new AiClient(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL ?? "gemini-1.5-flash");

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(cors({
    origin: (process.env.CORS_ORIGIN ?? "*").split(",").map(s => s.trim()).filter(Boolean),
    credentials: false,
  }));
  app.use(express.json({ limit: "1mb" }));

  // Request log (skip in tests).
  if (process.env.NODE_ENV !== "test") {
    app.use((req, _res, next) => {
      logger.debug({ method: req.method, path: req.path, ip: req.ip }, "req");
      next();
    });
  }

  // API routes.
  app.use("/api/auth",      authRouter(auth));
  app.use("/api/telemetry", telemetryRouter(db, auth));
  app.use("/api/inverters", invertersRouter(db, auth));
  app.use("/api/stats",     statsRouter(db, auth));
  app.use("/api/ai",        aiRouter(db, auth, ai));
  app.use("/api/stream",    streamRouter(auth));
  app.use("/api/health",    healthRouter(db, ai));

  // Setup wizard HTML when no user exists yet. We only serve this on the
  // /setup route, not on /, so a fresh boot doesn't accidentally shadow
  // the SPA before the user is initialized.
  app.get("/setup", (_req, res) => {
    if (db.hasUser()) { res.redirect("/"); return; }
    res.type("html").send(setupWizardHtml());
  });

  // Frontend: in production serve ../dist (Vite build output).
  // In development the Vite dev server (root package.json "dev:frontend")
  // handles the UI; this backend just owns /api.
  if (NODE_ENV === "production") {
    const distDir = path.resolve(BACKEND_ROOT, "..", "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: false, maxAge: "1h" }));
      app.get("*", (req, res, next) => {
        if (req.path.startsWith("/api/")) return next();
        res.sendFile(path.join(distDir, "index.html"));
      });
      logger.info({ distDir }, "Serving built frontend from /dist");
    } else {
      logger.warn("Production mode but ../dist not found — only API will respond");
      app.get("/", (_req, res) => {
        res.type("html").send(indexFallbackHtml(db, ai));
      });
    }
  } else {
    app.get("/", (_req, res) => {
      res.type("html").send(indexFallbackHtml(db, ai));
    });
  }

  app.use(notFound);
  app.use(errorHandler);

  // SSE poller.
  const stopPoller = startTelemetryPoller(db);

  const server = app.listen(PORT, BIND_HOST, () => {
    logger.info(
      {
        port: PORT,
        bind: BIND_HOST,
        env: NODE_ENV,
        db: DB_FILE,
        ingest_token_configured: Boolean(process.env.INGEST_TOKEN),
        user_initialized: db.hasUser(),
      },
      `Listening on :${PORT}`,
    );
  });

  const shutdown = (sig: string) => () => {
    logger.info({ sig }, "Shutting down");
    stopPoller();
    server.close(() => {
      try { db.conn.close(); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGINT", shutdown("SIGINT"));
  process.on("SIGTERM", shutdown("SIGTERM"));

  return { app, server, db, auth, ai, stopPoller };
}

/**
 * Make sure the secrets we need to boot are present. JWT_SECRET and
 * INGEST_TOKEN both default to a random hex on first run. We write
 * them to .env.local so they survive restarts.
 */
function ensureSecrets(): void {
  let changed = false;
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = Db.newToken(32);
    upsertEnv(ENV_PATH, "JWT_SECRET", process.env.JWT_SECRET);
    changed = true;
  }
  if (!process.env.INGEST_TOKEN) {
    process.env.INGEST_TOKEN = Db.newToken(24);
    upsertEnv(ENV_PATH, "INGEST_TOKEN", process.env.INGEST_TOKEN);
    changed = true;
    logger.info({ ingest_token: process.env.INGEST_TOKEN }, "Generated INGEST_TOKEN — devices must use it as Bearer");
  }
  if (changed) {
    logger.info({ path: ENV_PATH }, "Wrote generated secrets to .env.local");
  }
}

function upsertEnv(filePath: string, key: string, value: string): void {
  let lines: string[] = [];
  if (fs.existsSync(filePath)) {
    lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  }
  let found = false;
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("#") || !trimmed.includes("=")) { out.push(raw); continue; }
    const k = trimmed.slice(0, trimmed.indexOf("=")).trim();
    if (k === key) {
      out.push(`${key}=${value}`);
      found = true;
    } else {
      out.push(raw);
    }
  }
  if (!found) out.push(`${key}=${value}`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, out.join("\n") + "\n", { mode: 0o600 });
}

function indexFallbackHtml(db: Db, ai: AiClient): string {
  const ready = db.hasUser();
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Sunny Side Up</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:720px;margin:3rem auto;padding:0 1rem;color:#1a1a1a;line-height:1.5}
  h1{color:#f59e0b}
  pre{background:#f4f4f5;padding:.8em;border-radius:6px;overflow:auto}
  .ok{color:#16a34a}.warn{color:#d97706}.err{color:#dc2626}
  a{color:#2563eb}
</style></head><body>
<h1>☀️ Sunny Side Up — Backend</h1>
<p>The backend is running. The frontend is built separately.</p>
<p>Status: <span class="${ready ? "ok" : "warn"}">${ready ? "initialized" : "needs setup"}</span></p>
<ul>
  <li>Health: <a href="/api/health">/api/health</a></li>
  <li>Setup wizard: <a href="/setup">/setup</a>${ready ? " (already done — redirects to /)" : ""}</li>
  <li>AI key: <span class="${ai.hasKey() ? "ok" : "warn"}">${ai.hasKey() ? "configured" : "not set (AI will return ok:false,error:no_key)"}</span></li>
</ul>
<p>Useful endpoints:</p>
<pre>curl -s http://localhost:${process.env.PORT ?? 3000}/api/health
curl -s -X POST http://localhost:${process.env.PORT ?? 3000}/api/auth/setup -H 'content-type: application/json' -d '{"password":"hunter2"}'
curl -s -X POST http://localhost:${process.env.PORT ?? 3000}/api/auth/login -H 'content-type: application/json' -d '{"password":"hunter2"}'</pre>
</body></html>`;
}

function setupWizardHtml(): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Sunny Side Up — Setup</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:520px;margin:4rem auto;padding:0 1rem;color:#1a1a1a;line-height:1.5}
  h1{color:#f59e0b}
  form{display:flex;flex-direction:column;gap:.8rem;margin-top:1.2rem}
  input,button{font:inherit;padding:.6em .8em;border-radius:6px;border:1px solid #d4d4d8}
  button{background:#f59e0b;color:#fff;border-color:transparent;cursor:pointer}
  button:disabled{opacity:.6;cursor:not-allowed}
  .err{color:#dc2626;margin-top:.8rem}
  pre{background:#f4f4f5;padding:.8em;border-radius:6px;overflow:auto;font-size:.85em}
</style></head><body>
<h1>☀️ Sunny Side Up — First-Run Setup</h1>
<p>Pick a password for the local owner account. You'll use it to log in to the dashboard. The device-ingest token is generated automatically.</p>
<form id="f">
  <label>Password <input id="pw" type="password" minlength="4" required autofocus></label>
  <button type="submit">Create account</button>
</form>
<div id="out"></div>
<script>
  const f = document.getElementById('f'), out = document.getElementById('out');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    out.textContent = 'Working…';
    try {
      const r = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: f.querySelector('#pw').value }),
      });
      const j = await r.json();
      if (!r.ok) { out.className = 'err'; out.textContent = (j.error && j.error.message) || ('HTTP ' + r.status); return; }
      out.className = '';
      out.innerHTML = '<p>✅ Account created. JWT saved to localStorage.</p>' +
                      '<pre>' + JSON.stringify({ token: j.token.slice(0, 32) + '…', user: j.user }, null, 2) + '</pre>' +
                      '<p>Open the dashboard at <a href="/">/</a>.</p>';
      try { localStorage.setItem('sunny.jwt', j.token); } catch {}
    } catch (err) {
      out.className = 'err'; out.textContent = String(err);
    }
  });
</script>
</body></html>`;
}

// Run unless we're being imported (e.g. by tests).
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  main().catch((e) => {
    logger.fatal({ err: e }, "Fatal boot error");
    process.exit(1);
  });
}

export { main as startServer };
export type { Express };
