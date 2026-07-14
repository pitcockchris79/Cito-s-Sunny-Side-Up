/**
 * SSE client for Sunny Side Up live telemetry stream.
 * Includes JWT in query param; reconnects with exponential backoff.
 */

import { getBaseUrl } from './api';

export interface TelemetryUpdate {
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
}

type SSECallback = (data: TelemetryUpdate) => void;
type ErrorCallback = (err: Event | Error) => void;

const INITIAL_DELAY_MS = 1000;
const MAX_DELAY_MS = 30000;
const BACKOFF_MULTIPLIER = 2;

export class SSEClient {
  private url: string;
  private callbacks: SSECallback[] = [];
  private errorCallbacks: ErrorCallback[] = [];
  private eventSource: EventSource | null = null;
  private delayMs: number = INITIAL_DELAY_MS;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed: boolean = false;

  constructor() {
    const base = getBaseUrl();
    const jwt = localStorage.getItem('solar_jwt') || '';
    this.url = `${base}/api/stream${jwt ? `?token=${encodeURIComponent(jwt)}` : ''}`;
  }

  onMessage(cb: SSECallback): void {
    this.callbacks.push(cb);
  }

  onError(cb: ErrorCallback): void {
    this.errorCallbacks.push(cb);
  }

  connect(): void {
    if (this.destroyed) return;
    this.teardown();

    try {
      this.eventSource = new EventSource(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.eventSource.onopen = () => {
      // Reset backoff on successful connection
      this.delayMs = INITIAL_DELAY_MS;
    };

    this.eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as TelemetryUpdate;
        this.callbacks.forEach((cb) => cb(data));
      } catch (err) {
        console.error('[SSE] Failed to parse message:', err);
      }
    };

    this.eventSource.onerror = (event) => {
      const err = new Error('SSE connection error') as Error & { event: Event };
      err.event = event;
      this.errorCallbacks.forEach((cb) => cb(err));
      this.eventSource?.close();
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.delayMs = Math.min(this.delayMs * BACKOFF_MULTIPLIER, MAX_DELAY_MS);
      this.connect();
    }, this.delayMs);
  }

  private teardown(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  /** Force a reconnect with fresh URL (e.g., after JWT change). */
  reconnect(): void {
    const jwt = localStorage.getItem('solar_jwt') || '';
    const base = getBaseUrl();
    this.url = `${base}/api/stream${jwt ? `?token=${encodeURIComponent(jwt)}` : ''}`;
    this.delayMs = INITIAL_DELAY_MS;
    this.connect();
  }

  destroy(): void {
    this.destroyed = true;
    this.teardown();
    this.callbacks = [];
    this.errorCallbacks = [];
  }
}
