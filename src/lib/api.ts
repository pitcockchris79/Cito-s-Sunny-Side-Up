/**
 * Resolves the correct API URL for local development and distributed desktop builds (Tauri).
 * Tauri runs the frontend in a custom protocol (tauri:// or asset://) and does not host
 * the Node/Express server locally inside the binary.
 */
export function getApiUrl(endpoint: string): string {
  const isTauri = typeof window !== 'undefined' && (
    (window as any).__TAURI__ !== undefined || 
    window.location.protocol.startsWith('tauri') || 
    window.location.protocol.startsWith('asset')
  );

  if (isTauri) {
    // In Tauri, route API requests to your deployed live Cloud Run server
    const cloudBase = 'https://ais-pre-bmyr3u6duixafk75g2c3gk-850092276648.us-east1.run.app';
    return `${cloudBase}${endpoint}`;
  }

  // Otherwise, use relative URLs (works for dev server and direct web deployment)
  return endpoint;
}

/**
 * Robust fetch wrapper that automatically handles:
 * 1. Base URL resolution across Tauri and web environments
 * 2. Automatic JSON Content-Type headers when body is supplied
 * 3. Authorization Bearer token injection from localStorage or env vars
 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let url: string;
  if (typeof input === 'string') {
    url = input.startsWith('/') ? getApiUrl(input) : input;
  } else if (input instanceof URL) {
    url = input.toString();
  } else {
    url = input.url.startsWith('/') ? getApiUrl(input.url) : input.url;
  }

  const headers = new Headers(init?.headers);

  // Auto-inject JSON Content-Type if body is present as a string and not already defined
  if (init?.body && !headers.has('Content-Type') && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  // Auto-inject Authorization header if token is stored in localStorage or env
  const token = typeof window !== 'undefined'
    ? (localStorage.getItem('sunny_api_token') || (import.meta as any).env?.VITE_API_TOKEN)
    : undefined;

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  return fetch(url, {
    ...init,
    headers,
  });
}

