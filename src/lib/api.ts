/**
 * Resolves the correct API URL for local development and distributed desktop builds (Tauri).
 * Tauri runs the frontend in a custom protocol (tauri:// or asset://) and does not host
 * the Node/Express server locally inside the binary.
 *
 * Override the base URL at build time with VITE_API_BASE (e.g. http://<tailnet-ip>:3000
 * for Tailscale, or https://your-cloud-run-url for hosted deployments).
 */
export function getApiUrl(endpoint: string): string {
  const isTauri = typeof window !== 'undefined' && (
    (window as any).__TAURI__ !== undefined ||
    window.location.protocol.startsWith('tauri') ||
    window.location.protocol.startsWith('asset')
  );

  // Build-time override (VITE_API_BASE=...) wins.
  const buildBase = (import.meta as any).env?.VITE_API_BASE;

  if (isTauri && !buildBase) {
    // Tauri builds without an explicit VITE_API_BASE fall back to the existing
    // pre-prod Cloud Run deployment. Local self-hosted Tauri builds should set
    // VITE_API_BASE to e.g. http://<this-machine-tailnet-name>.ts.net:3000.
    const cloudBase = 'https://ais-pre-bmyr3u6duixafk75g2c3gk-850092276648.us-east1.run.app';
    return `${cloudBase}${endpoint}`;
  }

  const base = buildBase || '';
  return `${base}${endpoint}`;
}

/**
 * Reads the API bearer token, in priority order:
 *   1. Build-time VITE_API_TOKEN (Vite injects at build)
 *   2. Runtime localStorage value under "sunny_api_token"
 *   3. Empty string (caller proceeds without auth header)
 */
export function getApiToken(): string {
  const buildTok = (import.meta as any).env?.VITE_API_TOKEN;
  if (typeof buildTok === 'string' && buildTok.length > 0) return buildTok;
  try {
    const stored = localStorage.getItem('sunny_api_token');
    if (stored && stored.length > 0) return stored;
  } catch {
    // localStorage may be unavailable (private mode, server-side render, etc.)
  }
  return '';
}

export function setApiToken(token: string | null) {
  try {
    if (token && token.length > 0) {
      localStorage.setItem('sunny_api_token', token);
    } else {
      localStorage.removeItem('sunny_api_token');
    }
  } catch {
    // ignore
  }
}

/**
 * fetch wrapper that resolves the API URL and attaches a Bearer token when one
 * is configured. Use this for all /api/* calls from the frontend.
 */
export async function apiFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  const url = getApiUrl(endpoint);
  const token = getApiToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...options, headers });
}
