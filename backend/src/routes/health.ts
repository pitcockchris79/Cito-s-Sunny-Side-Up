/**
 * routes/health.ts — GET /api/health  (no auth)
 *
 * Returns:
 *   {
 *     ok: true | false,
 *     db: "ok" | "error",
 *     gemini_configured: boolean,
 *     user_initialized: boolean,
 *     version: "2.0.0",
 *     uptime_s: number
 *   }
 */

import { Router } from "express";
import type { Db } from "../db.js";
import type { AiClient } from "../ai.js";

const VERSION = "2.0.0";

export function healthRouter(db: Db, ai: AiClient): Router {
  const r = Router();

  r.get("/", (_req, res) => {
    let dbStatus: "ok" | "error" = "ok";
    try {
      // Cheapest possible DB ping.
      db.prep("SELECT 1").get();
    } catch {
      dbStatus = "error";
    }
    res.json({
      ok: dbStatus === "ok",
      db: dbStatus,
      gemini_configured: ai.hasKey(),
      user_initialized: db.hasUser(),
      version: VERSION,
      uptime_s: Math.round(process.uptime()),
      ingest_token_configured: Boolean(process.env.INGEST_TOKEN),
    });
  });

  return r;
}
