/**
 * routes/stats.ts — GET /api/stats/summary?range=24h|7d|30d
 */

import { Router } from "express";
import { z } from "zod";
import { Auth } from "../auth.js";
import type { Db } from "../db.js";
import { ah } from "../httpError.js";

export function statsRouter(db: Db, auth: Auth): Router {
  const r = Router();

  const Query = z.object({
    range: z.enum(["24h", "7d", "30d"]).default("24h"),
  });

  const summary = (req: any, res: any) => {
    const { range } = Query.parse(req.query);
    const s = db.summary(range);
    res.json({ ok: true, ...s });
  };

  r.get("/summary", auth.requireUser, ah(summary));
  return r;
}
