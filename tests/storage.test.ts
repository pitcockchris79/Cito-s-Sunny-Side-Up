import { describe, expect, it, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createStorage, type LogEntry } from '../server/storage.js';

describe('SqliteStorage rollup & bounded queries', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDbPath() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssu-storage-test-'));
    tempDirs.push(dir);
    return path.join(dir, 'test.db');
  }

  it('compacts old rows without nested transaction error and preserves NULL columns as undefined', () => {
    const storage = createStorage({ mode: 'local', sqlitePath: makeTempDbPath() });
    try {
      const oldBase = Date.now() - 96 * 3_600_000; // 96h ago (> 72h cutoff)
      const recentBase = Date.now() - 10 * 60_000; // 10m ago
      const batch: LogEntry[] = [];

      for (let i = 0; i < 30; i++) {
        batch.push({
          id: `old-${i}`,
          timestamp: new Date(oldBase + i * 10_000).toISOString(),
          solarVolts: 100,
          solarAmps: 2,
          solarWatts: 200,
          inverterVolts: 120,
          inverterAmps: 1.5,
          inverterWatts: 180,
          efficiency: 90,
          lossWatts: 20,
          // Leave panelTemp & batterySoC undefined to verify NULL is NOT averaged as 0
          systemMode: 'hybrid',
          weather: 'sunny',
        });
      }
      batch.push({
        id: 'recent-1',
        timestamp: new Date(recentBase).toISOString(),
        solarVolts: 110,
        solarAmps: 3,
        solarWatts: 330,
        inverterVolts: 120,
        inverterAmps: 2.5,
        inverterWatts: 300,
        efficiency: 91,
        lossWatts: 30,
        batterySoC: 85,
        systemMode: 'hybrid',
        weather: 'sunny',
      });

      storage.upsertLogs(batch);
      const res = storage.rollupOldLogs!(72, 5);
      expect(res.compacted).toBe(30);
      expect(res.buckets).toBeGreaterThanOrEqual(1);
      expect(res.buckets).toBeLessThan(30);

      const all = storage.listLogs();
      const rolled = all.find((r) => r.id.startsWith('rollup-'));
      expect(rolled).toBeDefined();
      expect(rolled!.solarWatts).toBe(200);
      expect(rolled!.panelTemp).toBeUndefined();
      expect(rolled!.batterySoC).toBeUndefined();

      // Verify bounded listLogsSince returns only recent rows
      const since = storage.listLogsSince!(new Date(Date.now() - 3_600_000).toISOString());
      expect(since.map((r) => r.id)).toEqual(['recent-1']);
    } finally {
      storage.close();
    }
  });
});
