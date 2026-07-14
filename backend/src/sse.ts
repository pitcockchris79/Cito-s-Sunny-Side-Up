/**
 * sse.ts — Server-Sent Events for live telemetry.
 *
 * Implementation choice: lightweight polling, not a SQLite trigger.
 * Rationale: better-sqlite3 is synchronous and a polling loop is
 * trivially cheap. SQLite triggers in Node would require either
 * sqlite3's async API (worse) or a custom build callback (fragile).
 * For a 1-Hz telemetry rate the overhead is negligible — one indexed
 * range query per second per connected client.
 *
 * Each connected client gets its own poller. We keep a Set of clients
 * per "topic" (currently just "telemetry"). We send a `:keepalive`
 * comment every 25s so proxies (and curl) don't drop the connection.
 *
 * The poller hands off the actual write to the SSE response; errors
 * abort the loop and the client is removed.
 */

import type { Response } from "express";
import { logger } from "./logger.js";
import type { Db, TelemetryRow } from "./db.js";

type Client = {
  id: number;
  res: Response;
  lastId: number;
  topic: string;
  keepalive?: NodeJS.Timeout;
};

let nextId = 1;
const clientsByTopic = new Map<string, Set<Client>>();

export function addClient(res: Response, topic: string, sinceId: number): Client {
  const c: Client = { id: nextId++, res, lastId: sinceId, topic };
  let set = clientsByTopic.get(topic);
  if (!set) { set = new Set(); clientsByTopic.set(topic, set); }
  set.add(c);
  // 25s keepalive (slightly under typical 30s proxy idle timeout).
  c.keepalive = setInterval(() => {
    try { c.res.write(`: keepalive ${Date.now()}\n\n`); }
    catch { removeClient(c); }
  }, 25_000);
  logger.debug({ id: c.id, topic, sinceId }, "SSE client added");
  return c;
}

export function removeClient(c: Client): void {
  const set = clientsByTopic.get(c.topic);
  if (set) set.delete(c);
  if (c.keepalive) clearInterval(c.keepalive);
  try { c.res.end(); } catch { /* socket already closed */ }
  logger.debug({ id: c.id, topic: c.topic }, "SSE client removed");
}

export function clientCount(topic = "telemetry"): number {
  return clientsByTopic.get(topic)?.size ?? 0;
}

/**
 * Push new telemetry rows to every connected client. Returns the number
 * of rows sent. Safe to call even when no clients are connected.
 */
export function broadcastTelemetry(db: Db, rows: TelemetryRow[]): number {
  if (rows.length === 0) return 0;
  const set = clientsByTopic.get("telemetry");
  if (!set || set.size === 0) return 0;
  for (const c of set) {
    const fresh = rows.filter(r => r.id > c.lastId);
    if (fresh.length === 0) continue;
    c.lastId = fresh[fresh.length - 1].id;
    try {
      for (const r of fresh) {
        c.res.write(`event: telemetry\n`);
        c.res.write(`id: ${r.id}\n`);
        c.res.write(`data: ${JSON.stringify(r)}\n\n`);
      }
    } catch {
      removeClient(c);
    }
  }
  return rows.length;
}

/**
 * Start a 1-second poller that fans new rows out to subscribers. Returns
 * a stop function for clean shutdown / tests.
 */
export function startTelemetryPoller(db: Db): () => void {
  let lastId = (db.prep<[]>("SELECT MAX(id) AS m FROM telemetry").get() as { m: number | null } | undefined)?.m ?? 0;
  const tick = setInterval(() => {
    try {
      const rows = db.listTelemetry({ afterId: lastId, limit: 5000 });
      if (rows.length === 0) return;
      lastId = rows[rows.length - 1].id;
      broadcastTelemetry(db, rows);
    } catch (e) {
      logger.error({ err: e }, "SSE poller error");
    }
  }, 1000);
  return () => clearInterval(tick);
}
