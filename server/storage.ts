import { createRequire } from 'node:module';
import path from 'path';
import fs from 'fs';

const require = createRequire(path.resolve(process.cwd(), 'package.json'));

// Server-side mirror of the LogEntry interface. Keep in sync with src/types.ts.
export interface LogEntry {
  id: string;
  timestamp: string;
  solarVolts: number;
  solarAmps: number;
  solarWatts: number;
  inverterVolts: number;
  inverterAmps: number;
  inverterWatts: number;
  efficiency: number;
  lossWatts: number;
  panelTemp?: number;
  gridFreq?: number;
  batterySoC?: number;
  batteryVolts?: number;
  batteryAmps?: number;
  extra?: Record<string, number | boolean | string | null>;
  systemMode?: 'grid-tied' | 'hybrid' | 'off-grid';
  weather?: 'sunny' | 'cloudy' | 'overcast' | 'rainy' | 'shaded' | 'unknown';
  notes?: string;
  userId?: string;
}

export interface Storage {
  readonly mode: 'local' | 'firebase';
  listLogs(limit?: number): LogEntry[];
  listLogsSince?(sinceIso: string, limit?: number): LogEntry[];
  upsertLogs(logs: LogEntry[]): void;
  deleteLog(id: string): void;
  deleteAllLogs(): void;
  upsertLinkStatus(status: LinkStatus): void;
  getLinkStatus(): LinkStatus | null;
  rollupOldLogs?(olderThanHours?: number, bucketMinutes?: number): { compacted: number; buckets: number };
  close(): void;
}

/** Live state of the inverter link (USB bridge -> server). */
export interface LinkStatus {
  state?: 'connected' | 'degraded' | 'down';
  port?: string;
  protocol?: string;
  map?: string;
  lastReadingAt?: string;
  batteryVolts?: number;
  batteryOnly?: boolean;
  raw?: number[];
  flaps?: number;
  lastError?: string;
  updatedAt?: string;
}

class SqliteStorage implements Storage {
  readonly mode = 'local' as const;
  private db: any;
  private lastPruneAt = 0;

  /**
   * Retention. A 5-second poller writes ~17k rows/day and the dashboard
   * fetches the whole table, so keep it bounded.
   *   LOG_RETENTION_DAYS - drop rows older than this (default 30, 0 = keep)
   *   LOG_MAX_ROWS       - hard cap on row count (default 100000)
   */
  private pruneLogs(): void {
    const days = parseInt(process.env.LOG_RETENTION_DAYS || '30', 10);
    const maxRows = parseInt(process.env.LOG_MAX_ROWS || '100000', 10);
    const now = Date.now();
    if (this.lastPruneAt && now - this.lastPruneAt < 10 * 60 * 1000) return;
    this.lastPruneAt = now;
    try {
      if (Number.isFinite(days) && days > 0) {
        const cutoff = new Date(now - days * 86400000).toISOString();
        this.db.prepare('DELETE FROM logs WHERE timestamp < ?').run(cutoff);
      }
      if (Number.isFinite(maxRows) && maxRows > 0) {
        this.db.prepare(
          'DELETE FROM logs WHERE id NOT IN (SELECT id FROM logs ORDER BY timestamp DESC LIMIT ?)'
        ).run(maxRows);
      }
    } catch (e) {
      console.warn('[storage] prune failed:', e);
    }
  }

  constructor(filePath: string, DatabaseSync: any) {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });

    this.db = new DatabaseSync(filePath);
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    } catch { /* ignore on older builds */ }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        solar_volts REAL NOT NULL,
        solar_amps REAL NOT NULL,
        solar_watts REAL NOT NULL,
        inverter_volts REAL NOT NULL,
        inverter_amps REAL NOT NULL,
        inverter_watts REAL NOT NULL,
        efficiency REAL NOT NULL,
        loss_watts REAL NOT NULL,
        panel_temp REAL,
        grid_freq REAL,
        battery_soc REAL,
        battery_volts REAL,
        battery_amps REAL,
        extra TEXT,
        system_mode TEXT,
        weather TEXT,
        notes TEXT,
        user_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(timestamp);
      CREATE TABLE IF NOT EXISTS link_status (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        state TEXT,
        port TEXT,
        protocol TEXT,
        map TEXT,
        last_reading_at TEXT,
        battery_volts REAL,
        battery_only INTEGER,
        raw TEXT,
        flaps INTEGER,
        last_error TEXT,
        updated_at TEXT
      );
    `);
    // Databases created before these columns existed.
    try { this.db.exec('ALTER TABLE logs ADD COLUMN battery_volts REAL'); } catch { /* already present */ }
    try { this.db.exec('ALTER TABLE logs ADD COLUMN battery_amps REAL'); } catch { /* already present */ }
    try { this.db.exec('ALTER TABLE logs ADD COLUMN extra TEXT'); } catch { /* already present */ }
    try { this.db.exec('ALTER TABLE link_status ADD COLUMN battery_only INTEGER'); } catch { /* already present */ }
    try { this.db.exec('ALTER TABLE link_status ADD COLUMN raw TEXT'); } catch { /* already present */ }
  }

  listLogs(limit?: number): LogEntry[] {
    // SQL prepared once per call: when limit is provided, return only the
    // newest N rows so real-time pollers don't fetch the whole table every tick.
    const sql = limit != null && limit > 0
      ? 'SELECT * FROM logs ORDER BY timestamp DESC LIMIT ?'
      : 'SELECT * FROM logs ORDER BY timestamp DESC';
    const rows = limit != null && limit > 0
      ? (this.db.prepare(sql).all(limit) as any[])
      : (this.db.prepare(sql).all() as any[]);
    return rows.map(rowToLog);
  }

  listLogsSince(sinceIso: string, limit?: number): LogEntry[] {
    const sql = limit != null && limit > 0
      ? 'SELECT * FROM logs WHERE timestamp >= ? ORDER BY timestamp ASC LIMIT ?'
      : 'SELECT * FROM logs WHERE timestamp >= ? ORDER BY timestamp ASC';
    const rows = limit != null && limit > 0
      ? (this.db.prepare(sql).all(sinceIso, limit) as any[])
      : (this.db.prepare(sql).all(sinceIso) as any[]);
    return rows.map(rowToLog);
  }

  /**
   * Compact raw 5-second rows older than `olderThanHours` (default 72h) into
   * `bucketMinutes`-minute averages (default 5m) so SQLite stays small and fast
   * across months/years while preserving full 5s resolution for the last 72h.
   */
  rollupOldLogs(olderThanHours = 72, bucketMinutes = 5): { compacted: number; buckets: number } {
    const cutoffIso = new Date(Date.now() - olderThanHours * 3_600_000).toISOString();
    const oldRows = this.db
      .prepare("SELECT * FROM logs WHERE timestamp < ? AND id NOT LIKE 'rollup-%' ORDER BY timestamp ASC")
      .all(cutoffIso) as any[];

    if (oldRows.length < 20) return { compacted: 0, buckets: 0 };

    const bucketMs = bucketMinutes * 60_000;
    const buckets = new Map<number, any[]>();
    for (const r of oldRows) {
      const ts = new Date(r.timestamp).getTime();
      if (!Number.isFinite(ts)) continue;
      const bKey = Math.floor(ts / bucketMs) * bucketMs;
      const arr = buckets.get(bKey);
      if (arr) arr.push(r);
      else buckets.set(bKey, [r]);
    }

    const avg = (arr: any[], col: string) => {
      let s = 0;
      let c = 0;
      for (const r of arr) {
        const raw = r[col];
        if (raw === null || raw === undefined || raw === '') continue;
        const v = Number(raw);
        if (Number.isFinite(v)) { s += v; c++; }
      }
      return c > 0 ? Math.round((s / c) * 100) / 100 : null;
    };

    const rolled: LogEntry[] = [];
    for (const [bKey, rows] of buckets.entries()) {
      const last = rows[rows.length - 1];
      const avgSoc = avg(rows, 'battery_soc');

      // Energy-weighted active efficiency across the bucket
      let activeAcSum = 0;
      let activeInSum = 0;
      let pvMaxW = 0;
      let acMaxW = 0;
      let battMinV = Infinity;
      const extraSums: Record<string, { sum: number; count: number }> = {};
      const extraNumericKeys = ['mainsWatts', 'mainsVolts', 'mainsAmps', 'loadPct', 'heatsinkTempC', 'dcdcTempC', 'apparentVA'];

      for (const r of rows) {
        const pvW = Number(r.solar_watts) || 0;
        const acW = Number(r.inverter_watts) || 0;
        const lossW = Number(r.loss_watts) || 0;
        const effVal = Number(r.efficiency) || 0;
        const bV = r.battery_volts !== null && r.battery_volts !== undefined ? Number(r.battery_volts) : NaN;
        if (pvW > pvMaxW) pvMaxW = pvW;
        if (acW > acMaxW) acMaxW = acW;
        if (Number.isFinite(bV) && bV > 0 && bV < battMinV) battMinV = bV;
        if (acW >= 18 && effVal > 0 && effVal <= 98) {
          activeAcSum += acW;
          activeInSum += acW + Math.max(0, lossW);
        }
        const ex = r.extra ? safeParseExtra(r.extra) : undefined;
        if (ex) {
          for (const k of extraNumericKeys) {
            const v = Number(ex[k]);
            if (ex[k] !== null && ex[k] !== undefined && Number.isFinite(v)) {
              const cur = extraSums[k] || { sum: 0, count: 0 };
              cur.sum += v;
              cur.count += 1;
              extraSums[k] = cur;
            }
          }
        }
      }

      const bucketEff = activeInSum > 0
        ? Math.min(98, Math.round((activeAcSum / activeInSum) * 1000) / 10)
        : Math.min(98, avg(rows, 'efficiency') ?? 0);

      const mergedExtra: Record<string, any> = { ...(safeParseExtra(last.extra) || {}) };
      for (const [k, agg] of Object.entries(extraSums)) {
        if (agg.count > 0) mergedExtra[k] = Math.round((agg.sum / agg.count) * 100) / 100;
      }
      mergedExtra.pvMaxW = Math.round(pvMaxW);
      mergedExtra.acMaxW = Math.round(acMaxW);
      if (Number.isFinite(battMinV)) mergedExtra.battMinV = Math.round(battMinV * 100) / 100;

      rolled.push({
        id: `rollup-${bKey}`,
        timestamp: new Date(bKey).toISOString(),
        solarVolts: avg(rows, 'solar_volts') ?? 0,
        solarAmps: avg(rows, 'solar_amps') ?? 0,
        solarWatts: Math.round(avg(rows, 'solar_watts') ?? 0),
        inverterVolts: avg(rows, 'inverter_volts') ?? 0,
        inverterAmps: avg(rows, 'inverter_amps') ?? 0,
        inverterWatts: Math.round(avg(rows, 'inverter_watts') ?? 0),
        efficiency: bucketEff,
        lossWatts: Math.round(avg(rows, 'loss_watts') ?? 0),
        panelTemp: avg(rows, 'panel_temp') ?? undefined,
        gridFreq: avg(rows, 'grid_freq') ?? undefined,
        batterySoC: avgSoc !== null ? Math.round(avgSoc) : undefined,
        batteryVolts: avg(rows, 'battery_volts') ?? undefined,
        batteryAmps: avg(rows, 'battery_amps') ?? undefined,
        extra: mergedExtra,
        systemMode: last.system_mode || 'hybrid',
        weather: last.weather || 'unknown',
        notes: `Rolled up (${rows.length} samples / ${bucketMinutes}m avg)`,
        userId: last.user_id || undefined,
      });
    }

    this.db.exec('BEGIN');
    try {
      this.upsertLogsRaw(rolled);
      this.db
        .prepare("DELETE FROM logs WHERE timestamp < ? AND id NOT LIKE 'rollup-%'")
        .run(cutoffIso);
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore if already rolled back */ }
      throw err;
    }

    return { compacted: oldRows.length, buckets: rolled.length };
  }

  private upsertLogsRaw(logs: LogEntry[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO logs (
        id, timestamp,
        solar_volts, solar_amps, solar_watts,
        inverter_volts, inverter_amps, inverter_watts,
        efficiency, loss_watts,
        panel_temp, grid_freq, battery_soc, battery_volts, battery_amps, extra,
        system_mode, weather, notes, user_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        timestamp       = excluded.timestamp,
        solar_volts     = excluded.solar_volts,
        solar_amps      = excluded.solar_amps,
        solar_watts     = excluded.solar_watts,
        inverter_volts  = excluded.inverter_volts,
        inverter_amps   = excluded.inverter_amps,
        inverter_watts  = excluded.inverter_watts,
        efficiency      = excluded.efficiency,
        loss_watts      = excluded.loss_watts,
        panel_temp      = excluded.panel_temp,
        grid_freq       = excluded.grid_freq,
        battery_soc     = excluded.battery_soc,
        battery_volts   = excluded.battery_volts,
        battery_amps    = excluded.battery_amps,
        extra           = excluded.extra,
        system_mode     = excluded.system_mode,
        weather         = excluded.weather,
        notes           = excluded.notes,
        user_id         = excluded.user_id
    `);
    for (const log of logs) {
      stmt.run(
        log.id, log.timestamp || new Date().toISOString(),
        log.solarVolts ?? 0, log.solarAmps ?? 0, log.solarWatts ?? 0,
        log.inverterVolts ?? 0, log.inverterAmps ?? 0, log.inverterWatts ?? 0,
        log.efficiency ?? 0, log.lossWatts ?? 0,
        log.panelTemp ?? null, log.gridFreq ?? null, log.batterySoC ?? null,
        log.batteryVolts ?? null,
        log.batteryAmps ?? null,
        log.extra ? JSON.stringify(log.extra) : null,
        log.systemMode ?? null, log.weather ?? null, log.notes ?? null,
        log.userId ?? null
      );
    }
  }

  upsertLogs(logs: LogEntry[]): void {
    if (logs.length === 0) return;
    const tx = this.db.prepare('BEGIN');
    const commit = this.db.prepare('COMMIT');
    const rollback = this.db.prepare('ROLLBACK');
    tx.run();
    try {
      this.upsertLogsRaw(logs);
      commit.run();
    } catch (e) {
      try { rollback.run(); } catch { /* ignore */ }
      throw e;
    }
    this.pruneLogs();
  }

  upsertLinkStatus(status: LinkStatus): void {
    this.db.prepare(`
      INSERT INTO link_status (id, state, port, protocol, map, last_reading_at, battery_volts, battery_only, raw, flaps, last_error, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        state = excluded.state, port = excluded.port, protocol = excluded.protocol,
        map = excluded.map, last_reading_at = excluded.last_reading_at,
        battery_volts = excluded.battery_volts, battery_only = excluded.battery_only,
        raw = excluded.raw, flaps = excluded.flaps,
        last_error = excluded.last_error, updated_at = excluded.updated_at
    `).run(
      status.state ?? null, status.port ?? null, status.protocol ?? null, status.map ?? null,
      status.lastReadingAt ?? null, status.batteryVolts ?? null,
      status.batteryOnly ? 1 : 0,
      status.raw ? JSON.stringify(status.raw) : null,
      status.flaps ?? null,
      status.lastError ?? null, status.updatedAt ?? new Date().toISOString()
    );
  }

  getLinkStatus(): LinkStatus | null {
    const row: any = this.db.prepare('SELECT * FROM link_status WHERE id = 1').get();
    if (!row) return null;
    return {
      state: row.state ?? undefined,
      port: row.port ?? undefined,
      protocol: row.protocol ?? undefined,
      map: row.map ?? undefined,
      lastReadingAt: row.last_reading_at ?? undefined,
      batteryVolts: row.battery_volts ?? undefined,
      batteryOnly: row.battery_only ? true : false,
      raw: row.raw ? safeParseExtra(row.raw) as any : undefined,
      flaps: row.flaps ?? undefined,
      lastError: row.last_error ?? undefined,
      updatedAt: row.updated_at ?? undefined,
    };
  }

  deleteLog(id: string): void {
    this.db.prepare('DELETE FROM logs WHERE id = ?').run(id);
  }

  deleteAllLogs(): void {
    this.db.prepare('DELETE FROM logs').run();
  }

  close() {
    this.db.close();
  }
}

class JsonFileStorage implements Storage {
  readonly mode = 'local' as const;
  private filePath: string;
  private logs: Map<string, LogEntry> = new Map();
  private linkStatus: LinkStatus | null = null;

  constructor(sqlitePath: string) {
    this.filePath = sqlitePath.replace(/\.db$/i, '.json');
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.id) this.logs.set(item.id, item);
          }
        }
      } catch {
        // start fresh if file is corrupt
      }
    }
  }

  private flush() {
    const arr = Array.from(this.logs.values());
    fs.writeFileSync(this.filePath, JSON.stringify(arr, null, 2), 'utf8');
  }

  listLogs(limit?: number): LogEntry[] {
    const sorted = Array.from(this.logs.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    return limit != null && limit > 0 ? sorted.slice(0, limit) : sorted;
  }

  listLogsSince(sinceIso: string, limit?: number): LogEntry[] {
    const sinceMs = Date.parse(sinceIso);
    const filtered = Array.from(this.logs.values())
      .filter((l) => Date.parse(l.timestamp) >= sinceMs)
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    return limit != null && limit > 0 ? filtered.slice(0, limit) : filtered;
  }

  upsertLogs(logs: LogEntry[]): void {
    for (const log of logs) {
      if (log && log.id) this.logs.set(log.id, log);
    }
    this.flush();
  }

  deleteLog(id: string): void {
    this.logs.delete(id);
    this.flush();
  }

  deleteAllLogs(): void {
    this.logs.clear();
    this.flush();
  }

  upsertLinkStatus(status: LinkStatus): void {
    this.linkStatus = status;
  }

  getLinkStatus(): LinkStatus | null {
    return this.linkStatus;
  }

  close() {}
}

class FirebasePassthroughStorage implements Storage {
  readonly mode = 'firebase' as const;
  listLogs(_limit?: number): LogEntry[] { throw notImpl('list'); }
  upsertLogs(_logs: LogEntry[]): void { throw notImpl('upsert'); }
  deleteLog(_id: string): void { throw notImpl('delete'); }
  deleteAllLogs(): void { throw notImpl('deleteAll'); }
  upsertLinkStatus(_status: LinkStatus): void { /* firebase mode has no local link */ }
  getLinkStatus(): LinkStatus | null { return null; }
  close() {}
}

function notImpl(op: string) {
  return new Error(
    `Storage operation '${op}' not available in firebase mode; the frontend talks to Firestore directly. ` +
    `Set STORAGE_MODE=local to use server-side SQLite.`
  );
}

function safeParseExtra(text: string): Record<string, any> | undefined {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function rowToLog(row: any): LogEntry {
  return {
    id: row.id,
    timestamp: row.timestamp,
    solarVolts: row.solar_volts,
    solarAmps: row.solar_amps,
    solarWatts: row.solar_watts,
    inverterVolts: row.inverter_volts,
    inverterAmps: row.inverter_amps,
    inverterWatts: row.inverter_watts,
    efficiency: row.efficiency,
    lossWatts: row.loss_watts,
    panelTemp: row.panel_temp ?? undefined,
    batteryVolts: row.battery_volts ?? undefined,
    batteryAmps: row.battery_amps ?? undefined,
    extra: row.extra ? safeParseExtra(row.extra) : undefined,
    gridFreq: row.grid_freq ?? undefined,
    batterySoC: row.battery_soc ?? undefined,
    systemMode: row.system_mode ?? undefined,
    weather: row.weather ?? undefined,
    notes: row.notes ?? undefined,
    userId: row.user_id ?? undefined,
  };
}

export interface StorageFactoryOptions {
  mode: string;
  sqlitePath?: string;
}

export function createStorage(opts: StorageFactoryOptions): Storage {
  if (opts.mode === 'local') {
    const filePath = opts.sqlitePath || path.join(process.cwd(), 'data', 'sunny.db');
    try {
      const { DatabaseSync } = require('node:sqlite');
      return new SqliteStorage(filePath, DatabaseSync);
    } catch (err: any) {
      console.warn(`[storage] node:sqlite unavailable (${err?.message || err}); using JSON file store fallback.`);
      return new JsonFileStorage(filePath);
    }
  }
  return new FirebasePassthroughStorage();
}
