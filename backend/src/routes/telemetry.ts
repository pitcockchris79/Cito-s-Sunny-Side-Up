/**
 * routes/telemetry.ts — POST /api/telemetry (device-token, ingest),
 *                       GET  /api/telemetry (user JWT, query).
 */

import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { Auth } from "../auth.js";
import type { Db } from "../db.js";
import { TelemetryInput, TelemetryInputLoose, TelemetryQuery } from "../zodSchemas.js";
import { ah, HttpError } from "../httpError.js";
import { logger } from "../logger.js";

export function telemetryRouter(db: Db, auth: Auth): Router {
  const r = Router();

  // Ingest path: ESP32 / phone / scripts on LAN. 1000 req/min is plenty
  // for a 1-Hz device; it tolerates a brief burst if the device buffers.
  const ingestLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 1000,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: { code: "rate_limited", message: "Ingest rate limit exceeded" } },
  });

  /** Coerce one parsed record into a row that fits the DB column list. */
  function toRow(parsed: z.infer<typeof TelemetryInput>, defaultInv: number) {
    return {
      inverter_id: parsed.inverter_id ?? defaultInv,
      ts:          parsed.ts ?? new Date().toISOString(),
      solar_v:     parsed.solar_v ?? null,
      solar_a:     parsed.solar_a ?? null,
      solar_w:     parsed.solar_w ?? null,
      battery_v:   parsed.battery_v ?? null,
      battery_a:   parsed.battery_a ?? null,
      battery_w:   parsed.battery_w ?? null,
      battery_soc: parsed.battery_soc ?? null,
      inverter_w:  parsed.inverter_w ?? null,
      load_w:      parsed.load_w ?? null,
      grid_w:      parsed.grid_w ?? null,
      frequency_hz:parsed.frequency_hz ?? null,
      panel_temp_c:parsed.panel_temp_c ?? null,
      weather:     parsed.weather ?? null,
      source:      parsed.source ?? null,
    };
  }

  const ingest = (req: any, res: any) => {
    const t0 = Date.now();
    const parsed = TelemetryInputLoose.parse(req.body);
    const records = Array.isArray(parsed) ? parsed : [parsed];
    if (records.length === 0) throw new HttpError(400, "empty_body", "No telemetry records");
    if (records.length > 1000) throw new HttpError(413, "too_many", "At most 1000 records per request");

    // Default inverter: the first one in the table, or 0 if none.
    const invs = db.listInverters();
    if (invs.length === 0) throw new HttpError(503, "no_inverters", "Add an inverter first");
    const defaultInv = invs[0].id;

    const rows = records.map(r => toRow(r, defaultInv));
    const n = db.insertTelemetryBulk(rows);
    db.logIngest(req.ip, n, Date.now() - t0);
    logger.debug({ n, ip: req.ip, durationMs: Date.now() - t0 }, "Ingested telemetry batch");
    res.status(201).json({ ok: true, inserted: n });
  };

  const query = (req: any, res: any) => {
    const q = TelemetryQuery.parse(req.query);
    let fromIso = q.from;
    let toIso = q.to;
    if (!fromIso && !toIso) {
      const now = new Date();
      toIso = now.toISOString();
      const f = new Date(now);
      f.setHours(f.getHours() - 24);
      fromIso = f.toISOString();
    }
    const rows = db.listTelemetry({
      fromIso,
      toIso,
      inverterId: q.inverter,
      afterId: q.afterId,
      limit: q.limit,
    });
    res.json({
      ok: true,
      count: rows.length,
      range: { from: fromIso ?? null, to: toIso ?? null },
      rows,
    });
  };

  r.post("/", auth.requireIngestToken, ingestLimiter, ah(ingest));
  r.get("/", auth.requireUser, ah(query));
  return r;
}
