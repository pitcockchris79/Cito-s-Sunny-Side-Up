/**
 * db.ts — SQLite layer for Sunny Side Up.
 *
 * Owns the better-sqlite3 connection, the migration runner, and a few
 * tiny helpers. Everything in the rest of the backend talks to the DB
 * through this module so the migration story lives in exactly one place.
 *
 * The schema is intentionally simple:
 *   - users: 1 row max (single-user local mode)
 *   - inverters: known telemetry sources
 *   - telemetry: time-series, indexed (inverter_id, ts)
 *   - alerts: AI / anomaly flags
 */

import Database, { type Database as DatabaseType, type Statement } from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { logger } from "./logger.js";

export type TelemetryRow = {
  id: number;
  inverter_id: number;
  ts: string;            // ISO8601
  solar_v: number | null;
  solar_a: number | null;
  solar_w: number | null;
  battery_v: number | null;
  battery_a: number | null;
  battery_w: number | null;
  battery_soc: number | null;
  inverter_w: number | null;
  load_w: number | null;
  grid_w: number | null;
  frequency_hz: number | null;
  panel_temp_c: number | null;
  weather: string | null;
  source: string | null;
};

export type InverterRow = {
  id: number;
  name: string;
  model: string | null;
  driver: string | null;
  host: string | null;
  port: number | null;
  unit_id: number | null;
  created_at: string;
};

export type AlertRow = {
  id: number;
  ts: string;
  severity: "info" | "warning" | "critical";
  source: string | null;
  message: string;
  acknowledged_at: string | null;
};

export type UserRow = {
  id: number;
  email: string | null;
  password_hash: string;
  system_mode: string;
  utility_rate: number;
  system_capacity_w: number;
  created_at: string;
  updated_at: string;
};

export class Db {
  readonly conn: DatabaseType;
  private readonly stmts = new Map<string, Statement>();

  constructor(file: string) {
    const dir = path.dirname(file);
    if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.conn = new Database(file);
    // WAL is the right default for a logger: writers don't block readers,
    // and the file is durable across crashes.
    this.conn.pragma("journal_mode = WAL");
    this.conn.pragma("foreign_keys = ON");
    this.conn.pragma("synchronous = NORMAL");
    this.migrate();
  }

  /** Prepare and cache a statement. Throws on bad SQL — that's a bug, not user input. */
  prep<T extends unknown[] = unknown[]>(sql: string): Statement<T> {
    const cached = this.stmts.get(sql);
    if (cached) return cached as Statement<T>;
    const s = this.conn.prepare<T>(sql);
    this.stmts.set(sql, s);
    return s;
  }

  private migrate(): void {
    this.conn.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        email             TEXT UNIQUE,
        password_hash     TEXT NOT NULL,
        system_mode       TEXT NOT NULL DEFAULT 'grid-tied',
        utility_rate      REAL NOT NULL DEFAULT 0.16,
        system_capacity_w INTEGER NOT NULL DEFAULT 4000,
        created_at        TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS inverters (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        model       TEXT,
        driver      TEXT,
        host        TEXT,
        port        INTEGER,
        unit_id     INTEGER,
        created_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS telemetry (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        inverter_id   INTEGER NOT NULL REFERENCES inverters(id) ON DELETE CASCADE,
        ts            TEXT NOT NULL,
        solar_v       REAL,
        solar_a       REAL,
        solar_w       REAL,
        battery_v     REAL,
        battery_a     REAL,
        battery_w     REAL,
        battery_soc   REAL,
        inverter_w    REAL,
        load_w        REAL,
        grid_w        REAL,
        frequency_hz  REAL,
        panel_temp_c  REAL,
        weather       TEXT,
        source        TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_inv_ts ON telemetry(inverter_id, ts);
      CREATE INDEX IF NOT EXISTS idx_telemetry_ts ON telemetry(ts);

      CREATE TABLE IF NOT EXISTS alerts (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        ts              TEXT NOT NULL DEFAULT (datetime('now')),
        severity        TEXT NOT NULL CHECK(severity IN ('info','warning','critical')),
        source          TEXT,
        message         TEXT NOT NULL,
        acknowledged_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts(ts);

      CREATE TABLE IF NOT EXISTS ingest_log (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ts         TEXT NOT NULL DEFAULT (datetime('now')),
        remote_ip  TEXT,
        rows       INTEGER NOT NULL,
        duration_ms INTEGER
      );
    `);

    // Seed a default inverter if none exists. This is convenient for a
    // local-only logger; users can rename it through the API.
    const count = (this.prep<[]>("SELECT COUNT(*) AS c FROM inverters").get() as { c: number } | undefined)?.c ?? 0;
    if (count === 0) {
      this.prep(
        "INSERT INTO inverters (name, model, driver, host, port, unit_id) VALUES (?, ?, ?, ?, ?, ?)"
      ).run("Inverter 1", "EASUN SMHA-4KW-U", "easun-modbus", "127.0.0.1", 502, 1);
      logger.info("Seeded default inverter row");
    }
  }

  // ----- User helpers (single-user local mode) -----
  getUser(): UserRow | undefined {
    return this.prep("SELECT * FROM users LIMIT 1").get() as UserRow | undefined;
  }
  hasUser(): boolean {
    return Boolean(this.getUser());
  }
  insertUser(passwordHash: string): UserRow {
    const info = this.prep(
      "INSERT INTO users (email, password_hash) VALUES (NULL, ?)"
    ).run(passwordHash);
    return this.getUserById(Number(info.lastInsertRowid))!;
  }
  getUserById(id: number): UserRow | undefined {
    return this.prep<[number]>("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  }
  updateUser(patch: Partial<Pick<UserRow, "system_mode" | "utility_rate" | "system_capacity_w" | "email">>): UserRow | undefined {
    const u = this.getUser();
    if (!u) return undefined;
    const fields: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      fields.push(`${k} = ?`);
      values.push(v);
    }
    if (fields.length === 0) return u;
    fields.push("updated_at = datetime('now')");
    values.push(u.id);
    this.prep(`UPDATE users SET ${fields.join(", ")} WHERE id = ?`).run(...values as never[]);
    return this.getUserById(u.id);
  }

  // ----- Inverters -----
  listInverters(): InverterRow[] {
    return this.prep("SELECT * FROM inverters ORDER BY id").all() as InverterRow[];
  }
  getInverter(id: number): InverterRow | undefined {
    return this.prep<[number]>("SELECT * FROM inverters WHERE id = ?").get(id) as InverterRow | undefined;
  }
  insertInverter(input: Omit<InverterRow, "id" | "created_at">): InverterRow {
    const info = this.prep(
      "INSERT INTO inverters (name, model, driver, host, port, unit_id) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(input.name, input.model ?? null, input.driver ?? null, input.host ?? null, input.port ?? null, input.unit_id ?? null);
    return this.getInverter(Number(info.lastInsertRowid))!;
  }
  deleteInverter(id: number): boolean {
    return this.prep<[number]>("DELETE FROM inverters WHERE id = ?").run(id).changes > 0;
  }

  // ----- Telemetry -----
  insertTelemetry(row: Omit<TelemetryRow, "id">): TelemetryRow {
    const info = this.prep(`
      INSERT INTO telemetry
        (inverter_id, ts, solar_v, solar_a, solar_w,
         battery_v, battery_a, battery_w, battery_soc,
         inverter_w, load_w, grid_w, frequency_hz, panel_temp_c,
         weather, source)
      VALUES
        (@inverter_id, @ts, @solar_v, @solar_a, @solar_w,
         @battery_v, @battery_a, @battery_w, @battery_soc,
         @inverter_w, @load_w, @grid_w, @frequency_hz, @panel_temp_c,
         @weather, @source)
    `).run(row as never);
    return this.getTelemetryById(Number(info.lastInsertRowid))!;
  }

  insertTelemetryBulk(rows: Omit<TelemetryRow, "id">[]): number {
    if (rows.length === 0) return 0;
    const stmt = this.prep(`
      INSERT INTO telemetry
        (inverter_id, ts, solar_v, solar_a, solar_w,
         battery_v, battery_a, battery_w, battery_soc,
         inverter_w, load_w, grid_w, frequency_hz, panel_temp_c,
         weather, source)
      VALUES
        (@inverter_id, @ts, @solar_v, @solar_a, @solar_w,
         @battery_v, @battery_a, @battery_w, @battery_soc,
         @inverter_w, @load_w, @grid_w, @frequency_hz, @panel_temp_c,
         @weather, @source)
    `);
    const insertMany = this.conn.transaction((batch: Omit<TelemetryRow, "id">[]) => {
      for (const r of batch) stmt.run(r as never);
    });
    insertMany(rows);
    return rows.length;
  }

  getTelemetryById(id: number): TelemetryRow | undefined {
    return this.prep<[number]>("SELECT * FROM telemetry WHERE id = ?").get(id) as TelemetryRow | undefined;
  }

  listTelemetry(opts: {
    fromIso?: string;
    toIso?: string;
    inverterId?: number;
    afterId?: number;
    limit?: number;
  }): TelemetryRow[] {
    const limit = Math.min(Math.max(opts.limit ?? 1000, 1), 10000);
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.fromIso) { where.push("ts >= ?"); params.push(opts.fromIso); }
    if (opts.toIso)   { where.push("ts <= ?"); params.push(opts.toIso);   }
    if (opts.inverterId !== undefined) { where.push("inverter_id = ?"); params.push(opts.inverterId); }
    if (opts.afterId !== undefined)    { where.push("id > ?");          params.push(opts.afterId);    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    return this.prep(
      `SELECT * FROM telemetry ${whereSql} ORDER BY ts ASC, id ASC LIMIT ?`
    ).all(...params, limit) as TelemetryRow[];
  }

  // ----- Stats -----
  /** Aggregate energy (Wh), peak (W), avg (W), and rough efficiency over a window. */
  summary(range: "24h" | "7d" | "30d"): {
    range: string;
    from: string;
    to: string;
    samples: number;
    energy_wh: number;
    peak_w: number;
    avg_w: number;
    efficiency: number | null;
  } {
    const now = new Date();
    const from = new Date(now);
    if (range === "24h") from.setHours(from.getHours() - 24);
    else if (range === "7d") from.setDate(from.getDate() - 7);
    else from.setDate(from.getDate() - 30);

    const row = this.prep<[string, string]>(`
      SELECT
        COUNT(*)          AS samples,
        COALESCE(SUM(solar_w),  0) AS sum_solar,
        COALESCE(SUM(inverter_w),0) AS sum_inverter,
        COALESCE(MAX(solar_w),  0) AS peak_solar
      FROM telemetry
      WHERE ts >= ? AND ts <= ?
    `).get(from.toISOString(), now.toISOString()) as {
      samples: number;
      sum_solar: number;
      sum_inverter: number;
      peak_solar: number;
    };

    // Telemetry samples in this logger are point-in-time watts, not
    // integrated energy. We treat the average sampling cadence (across the
    // window) as the integration step. For a real installer with a fixed
    // cadence the EASUN agent will send 1/min, so we fall back to 60s when
    // we have no better signal.
    const seconds = Math.max(1, (now.getTime() - from.getTime()) / 1000);
    const assumedStepSec = 60; // 1 minute baseline
    const energyWh = (row.sum_solar / Math.max(row.samples, 1)) * (seconds / 3600);
    const avgW = row.samples ? row.sum_solar / row.samples : 0;
    const efficiency = row.sum_solar > 0 ? row.sum_inverter / row.sum_solar : null;

    return {
      range,
      from: from.toISOString(),
      to: now.toISOString(),
      samples: row.samples,
      energy_wh: Math.round(energyWh * 100) / 100,
      peak_w: row.peak_solar,
      avg_w: Math.round(avgW * 100) / 100,
      efficiency: efficiency !== null ? Math.round(efficiency * 10000) / 100000 : null,
    };
  }

  // ----- Alerts -----
  insertAlert(severity: AlertRow["severity"], source: string | null, message: string): AlertRow {
    const info = this.prep(
      "INSERT INTO alerts (severity, source, message) VALUES (?, ?, ?)"
    ).run(severity, source, message);
    return this.prep<[number]>("SELECT * FROM alerts WHERE id = ?").get(Number(info.lastInsertRowid)) as AlertRow;
  }
  listAlerts(limit = 100): AlertRow[] {
    return this.prep<[number]>("SELECT * FROM alerts ORDER BY id DESC LIMIT ?").all(limit) as AlertRow[];
  }

  // ----- Ingest log -----
  logIngest(remoteIp: string | undefined, rows: number, durationMs: number): void {
    this.prep("INSERT INTO ingest_log (remote_ip, rows, duration_ms) VALUES (?, ?, ?)").run(remoteIp ?? null, rows, durationMs);
  }

  // ----- Misc -----
  /** Generate a strong random token. Used for ingest tokens and JWT secrets. */
  static newToken(bytes = 32): string {
    return crypto.randomBytes(bytes).toString("hex");
  }
}
