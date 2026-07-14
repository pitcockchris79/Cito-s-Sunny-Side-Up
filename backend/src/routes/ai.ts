/**
 * routes/ai.ts — POST /api/ai/analyze
 *
 * Strict 10/hour/user rate limit. If GEMINI_API_KEY is missing, the
 * client returns {ok:false, error:"no_key"} without a 5xx so the UI
 * can degrade gracefully.
 */

import { Router } from "express";
import rateLimit from "express-rate-limit";
import { Auth } from "../auth.js";
import type { Db } from "../db.js";
import type { AiClient } from "../ai.js";
import { AiAnalyzeInput } from "../zodSchemas.js";
import { ah } from "../httpError.js";

export function aiRouter(db: Db, auth: Auth, ai: AiClient): Router {
  const r = Router();

  const analyzeLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => {
      // Prefer the authenticated user id over the IP, so multiple users
      // on the same NAT don't share a bucket.
      const u = (req as { user?: { id: number } }).user;
      return u ? `u:${u.id}` : `ip:${req.ip ?? "?"}`;
    },
    message: { error: { code: "rate_limited", message: "AI analysis rate limit: 10/hour." } },
  });

  const analyze = async (req: any, res: any) => {
    const { range, question } = AiAnalyzeInput.parse(req.body ?? {});
    if (!ai.hasKey()) {
      res.json({ ok: false, error: "no_key" });
      return;
    }
    // Pull the window from the DB and pass it on.
    const now = new Date();
    const from = new Date(now);
    if (range === "24h") from.setHours(from.getHours() - 24);
    else if (range === "7d") from.setDate(from.getDate() - 7);
    else from.setDate(from.getDate() - 30);
    const rows = db.listTelemetry({
      fromIso: from.toISOString(),
      toIso: now.toISOString(),
      limit: 5000,
    });
    const u = (req as { user?: { system_capacity_w: number } }).user;
    const result = await ai.analyze({
      telemetry: rows,
      systemCapacityW: u?.system_capacity_w ?? 4000,
      question,
      range,
    });
    res.json(result);
  };

  r.post("/analyze", auth.requireUser, analyzeLimiter, ah(analyze));
  return r;
}
