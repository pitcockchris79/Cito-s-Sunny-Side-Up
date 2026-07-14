/**
 * API client for Sunny Side Up backend.
 * All calls include JWT from localStorage; auto-logout on 401.
 */

const DEFAULT_BASE = 'http://localhost:3000';

export function getBaseUrl(): string {
  return localStorage.getItem('solar_backend_url') || DEFAULT_BASE;
}

export function getApiUrl(endpoint: string): string {
  return `${getBaseUrl()}${endpoint}`;
}

function getJwt(): string | null {
  return localStorage.getItem('solar_jwt');
}

function logout() {
  localStorage.removeItem('solar_jwt');
  localStorage.removeItem('solar_user');
  window.location.reload();
}

async function request(
  method: string,
  endpoint: string,
  body?: unknown,
  options: RequestInit = {}
): Promise<Response> {
  const base = getBaseUrl();
  const url = `${base}${endpoint}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  const jwt = getJwt();
  if (jwt) {
    headers['Authorization'] = `Bearer ${jwt}`;
  }

  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...options,
  });

  if (response.status === 401) {
    logout();
    throw new Error('Unauthorized');
  }

  return response;
}

// ─── Auth ───────────────────────────────────────────────────────────────────

export interface LoginResponse {
  token: string;
  user: {
    id: string;
    email: string;
    displayName: string;
  };
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  const res = await request('POST', '/api/auth/login', { email, password });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Login failed');
  return data as LoginResponse;
}

export async function fetchHealth(): Promise<{ hasUser: boolean }> {
  const res = await fetch(getApiUrl('/api/health'));
  return res.json();
}

// ─── Telemetry ──────────────────────────────────────────────────────────────

export interface TelemetryRecord {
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
}

export interface TelemetryResponse {
  logs: TelemetryRecord[];
}

export async function fetchTelemetry(params: {
  from?: string;
  to?: string;
  limit?: number;
}): Promise<TelemetryRecord[]> {
  const qs = new URLSearchParams();
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await request('GET', `/api/telemetry?${qs.toString()}`);
  if (!res.ok) throw new Error('Failed to fetch telemetry');
  const data = (await res.json()) as TelemetryResponse;
  return data.logs;
}

// ─── Inverters ───────────────────────────────────────────────────────────────

export interface Inverter {
  id: string;
  name: string;
  model: string;
  maxCapacityW: number;
  createdAt: string;
}

export async function fetchInverters(): Promise<Inverter[]> {
  const res = await request('GET', '/api/inverters');
  if (!res.ok) throw new Error('Failed to fetch inverters');
  return res.json() as Promise<Inverter[]>;
}

export async function createInverter(data: Omit<Inverter, 'id' | 'createdAt'>): Promise<Inverter> {
  const res = await request('POST', '/api/inverters', data);
  if (!res.ok) throw new Error('Failed to create inverter');
  return res.json() as Promise<Inverter>;
}

export async function deleteInverter(id: string): Promise<void> {
  const res = await request('DELETE', `/api/inverters/${id}`);
  if (!res.ok) throw new Error('Failed to delete inverter');
}

// ─── AI Analysis ────────────────────────────────────────────────────────────

export interface AIAnalysisReport {
  timestamp: string;
  report: string;
}

export interface AnalyzePayload {
  logs: TelemetryRecord[];
  systemCapacityW: number;
}

export async function analyzePerformance(
  payload: AnalyzePayload
): Promise<AIAnalysisReport> {
  const res = await request('POST', '/api/ai/analyze', payload);
  const data = await res.json();

  if (!res.ok) {
    // Handle graceful "AI disabled" case
    if (res.status === 400 && data.error === 'no_key') {
      throw new Error('AI disabled — set GEMINI_API_KEY to enable');
    }
    throw new Error(data.error || 'AI analysis failed');
  }

  return data as AIAnalysisReport;
}

// ─── Seed logs ──────────────────────────────────────────────────────────────

export async function seedLogs(): Promise<TelemetryRecord[]> {
  const res = await fetch(getApiUrl('/api/seed-logs'));
  if (!res.ok) throw new Error('Failed to seed logs');
  const data = await res.json() as { logs: TelemetryRecord[] };
  return data.logs;
}
