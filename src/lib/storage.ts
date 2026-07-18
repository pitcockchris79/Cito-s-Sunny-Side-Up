/**
 * Frontend storage abstraction. Replaces direct Firestore calls in App.tsx with
 * a thin DataLayer interface so the same UI works against either:
 *
 *  - STORAGE_MODE=firebase  → Firestore on the client (cross-device sync, current default)
 *  - STORAGE_MODE=local     → SQLite via /api/logs on the server (self-hosted, no telemetry leaves the box)
 *
 * The active mode is detected at boot by GET /api/bootstrap. Settings
 * (systemMode, utilityRate, systemCapacityW) remain localStorage-only in both modes;
 * this layer owns **logs only**.
 */

import { LogEntry } from '../types';
import { apiFetch } from './api';

export type StorageMode = 'local' | 'firebase';

export interface DataLayer {
  readonly mode: StorageMode;
  readonly ready: boolean;

  /** Stable user identifier for this session (analytics / multi-user local dev). */
  userId(): string;

  listLogs(): Promise<LogEntry[]>;
  upsertLogs(logs: LogEntry[]): Promise<void>;
  deleteLog(id: string): Promise<void>;
  deleteAllLogs(): Promise<void>;
}

/* -------------------------------------------------------------------------- */
/*  Local (SQLite via /api/logs)                                              */
/* -------------------------------------------------------------------------- */

export class LocalDataLayer implements DataLayer {
  readonly mode: StorageMode = 'local';
  readonly ready = true;
  constructor(
    private readonly apiBase: string,
    private readonly userIdValue: string,
  ) {}

  userId() { return this.userIdValue; }

  async listLogs(): Promise<LogEntry[]> {
    const res = await apiFetch(this.url('/api/logs'));
    if (!res.ok) {
      throw new Error(`LocalDataLayer.listLogs failed: ${res.status} ${await res.text()}`);
    }
    const data = await res.json();
    return (data.logs || []) as LogEntry[];
  }

  async upsertLogs(logs: LogEntry[]): Promise<void> {
    if (logs.length === 0) return;
    const res = await apiFetch(this.url('/api/logs'), {
      method: 'POST',
      body: JSON.stringify({ logs }),
    });
    if (!res.ok) {
      throw new Error(`LocalDataLayer.upsertLogs failed: ${res.status} ${await res.text()}`);
    }
  }

  async deleteLog(id: string): Promise<void> {
    const res = await apiFetch(this.url(`/api/logs/${encodeURIComponent(id)}`), {
      method: 'DELETE',
    });
    if (!res.ok) {
      throw new Error(`LocalDataLayer.deleteLog failed: ${res.status} ${await res.text()}`);
    }
  }

  async deleteAllLogs(): Promise<void> {
    const res = await apiFetch(this.url('/api/logs'), { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(`LocalDataLayer.deleteAllLogs failed: ${res.status} ${await res.text()}`);
    }
  }

  private url(path: string): string {
    return `${this.apiBase}${path}`;
  }
}

/* -------------------------------------------------------------------------- */
/*  Firebase (existing Firestore path, extracted)                             */
/* -------------------------------------------------------------------------- */

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  orderBy,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';

export class FirebaseDataLayer implements DataLayer {
  readonly mode: StorageMode = 'firebase';
  readonly ready = true;
  private userIdValue: string | null = null;

  /**
   * Wait for the Firebase auth state to settle and capture the signed-in user's UID.
   * Promises either an authed user (uid captured) or null (signed-out).
   */
  static async awaitAuth(): Promise<{ uid: string | null }> {
    return new Promise((resolve) => {
      const unsub = onAuthStateChanged(auth, (user) => {
        unsub();
        resolve({ uid: user?.uid ?? null });
      });
    });
  }

  private collectionRef() {
    if (!auth.currentUser) {
      throw new Error('FirebaseDataLayer: no user signed in');
    }
    return collection(db, 'users', auth.currentUser.uid, 'logs');
  }

  userId() { return this.userIdValue || auth.currentUser?.uid || 'anon'; }

  async listLogs(): Promise<LogEntry[]> {
    if (!auth.currentUser) return [];
    const q = query(this.collectionRef(), orderBy('timestamp', 'asc'));
    const snap = await getDocs(q);
    const out: LogEntry[] = [];
    snap.forEach((d) => {
      out.push({ id: d.id, ...(d.data() as Omit<LogEntry, 'id'>) });
    });
    return out;
  }

  async upsertLogs(logs: LogEntry[]): Promise<void> {
    if (logs.length === 0 || !auth.currentUser) return;
    const batch = writeBatch(db);
    for (const log of logs) {
      const { id, ...rest } = log;
      const cleaned: Record<string, any> = { userId: auth.currentUser.uid };
      for (const [k, v] of Object.entries(rest)) {
        if (v !== undefined) cleaned[k] = v;
      }
      batch.set(doc(this.collectionRef(), log.id), cleaned, { merge: true });
    }
    await batch.commit();
  }

  async deleteLog(id: string): Promise<void> {
    if (!auth.currentUser) return;
    await deleteDoc(doc(this.collectionRef(), id));
  }

  async deleteAllLogs(): Promise<void> {
    if (!auth.currentUser) return;
    const snap = await getDocs(this.collectionRef());
    const batch = writeBatch(db);
    snap.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

/* -------------------------------------------------------------------------- */
/*  Bootstrap                                                                  */
/* -------------------------------------------------------------------------- */

export interface Bootstrap {
  mode: StorageMode;
  apiBase: string;
  requiresToken: boolean;
  userId: string;
}

function randomLocalUserId(): string {
  // Stable per-browser userId; cheap UUID-ish using crypto.
  try {
    const existing = localStorage.getItem('sunny_local_user_id');
    if (existing) return existing;
    const id = `local-${(crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)).slice(0, 12)}`;
    localStorage.setItem('sunny_local_user_id', id);
    return id;
  } catch {
    return `local-anon`;
  }
}

/**
 * Hit /api/bootstrap to detect which mode the server is configured for.
 * Defaults to 'firebase' if the server is unreachable (offline / 404).
 */
export async function detectMode(apiBase: string): Promise<{
  mode: StorageMode;
  apiBase: string;
  requiresToken: boolean;
}> {
  try {
    const res = await fetch(`${apiBase}/api/bootstrap`, { cache: 'no-store' });
    if (!res.ok) return { mode: 'firebase', apiBase, requiresToken: false };
    const data = await res.json();
    return {
      mode: (data.mode === 'local' ? 'local' : 'firebase') as StorageMode,
      apiBase,
      requiresToken: !!data.requiresToken,
    };
  } catch {
    return { mode: 'firebase', apiBase, requiresToken: false };
  }
}

/**
 * Build the right DataLayer for the detected mode. Caller should `await`
 * the FirebaseDataLayer.auth if it cares about waiting for sign-in.
 */
export async function createDataLayer(opts: {
  mode: StorageMode;
  apiBase: string;
}): Promise<DataLayer> {
  if (opts.mode === 'local') {
    return new LocalDataLayer(opts.apiBase, randomLocalUserId());
  }
  // Firebase mode: wait briefly for auth state so we don't race the auth flow.
  await FirebaseDataLayer.awaitAuth();
  return new FirebaseDataLayer();
}
