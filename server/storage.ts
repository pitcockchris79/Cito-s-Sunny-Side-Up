import { createRequire } from 'node:module';
import path from 'path';
import fs from 'fs';

const require = createRequire(import.meta.url);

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
  systemMode?: 'grid-tied' | 'hybrid' | 'off-grid';
  weather?: 'sunny' | 'cloudy' | 'overcast' | 'rainy' | 'shaded' | 'unknown';
  notes?: string;
  userId?: string;
}

export interface Storage {
  readonly mode: 'local' | 'firebase';
  listLogs(limit?: number): LogEntry[];
  upsertLogs(logs: LogEntry[]): void;
  deleteLog(id: string): void;
  deleteAllLogs(): void;
  close(): void;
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
      if (days > 0) {
        const cutoff = new Date(now - days * 86400000).toISOString();
        this.db.prepare('DELETE FROM logs WHERE timestamp < ?').run(cutoff);
      }
      if (maxRows > 0) {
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
        system_mode TEXT,
        weather TEXT,
        notes TEXT,
        user_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(timestamp);
    `);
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

  upsertLogs(logs: LogEntry[]): void {
    if (logs.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO logs (
        id, timestamp,
        solar_volts, solar_amps, solar_watts,
        inverter_volts, inverter_amps, inverter_watts,
        efficiency, loss_watts,
        panel_temp, grid_freq, battery_soc,
        system_mode, weather, notes, user_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        system_mode     = excluded.system_mode,
        weather         = excluded.weather,
        notes           = excluded.notes,
        user_id         = excluded.user_id
    `);
    const tx = this.db.prepare('BEGIN');
    const commit = this.db.prepare('COMMIT');
    const rollback = this.db.prepare('ROLLBACK');
    tx.run();
    try {
      for (const log of logs) {
        stmt.run(
          log.id, log.timestamp || new Date().toISOString(),
          log.solarVolts ?? 0, log.solarAmps ?? 0, log.solarWatts ?? 0,
          log.inverterVolts ?? 0, log.inverterAmps ?? 0, log.inverterWatts ?? 0,
          log.efficiency ?? 0, log.lossWatts ?? 0,
          log.panelTemp ?? null, log.gridFreq ?? null, log.batterySoC ?? null,
          log.systemMode ?? null, log.weather ?? null, log.notes ?? null,
          log.userId ?? null
        );
      }
      commit.run();
    } catch (e) {
      rollback.run();
      throw e;
    }
    this.pruneLogs();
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

  close() {}
}

class FirebasePassthroughStorage implements Storage {
  readonly mode = 'firebase' as const;
  listLogs(_limit?: number): LogEntry[] { throw notImpl('list'); }
  upsertLogs(_logs: LogEntry[]): void { throw notImpl('upsert'); }
  deleteLog(_id: string): void { throw notImpl('delete'); }
  deleteAllLogs(): void { throw notImpl('deleteAll'); }
  close() {}
}

function notImpl(op: string) {
  return new Error(
    `Storage operation '${op}' not available in firebase mode; the frontend talks to Firestore directly. ` +
    `Set STORAGE_MODE=local to use server-side SQLite.`
  );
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
