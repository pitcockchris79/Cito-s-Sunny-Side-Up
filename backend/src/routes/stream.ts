/**
 * routes/stream.ts — GET /api/stream  (Server-Sent Events)
 */

import { Router } from "express";
import { Auth } from "../auth.js";
import { addClient } from "../sse.js";
import { ah } from "../httpError.js";

export function streamRouter(auth: Auth): Router {
  const r = Router();

  const stream = (req: any, res: any) => {
    res.status(200);
    res.set({
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no", // disable nginx buffering, just in case
    });
    res.flushHeaders?.();
    // Initial hello so the client knows the stream is live.
    res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);

    const since = req.query.lastEventId ? Number(req.query.lastEventId) : 0;
    const client = addClient(res, "telemetry", Number.isFinite(since) ? since : 0);

    req.on("close", () => {
      // The sse module already has a try/catch on writes; this is a
      // belt-and-braces cleanup so we don't leak timers.
      // (Don't import removeClient here to avoid a circular import.)
      const set = (client as unknown as { keepalive?: NodeJS.Timeout });
      if (set.keepalive) clearInterval(set.keepalive);
    });
  };

  r.get("/", auth.requireUser, ah(stream));
  return r;
}
