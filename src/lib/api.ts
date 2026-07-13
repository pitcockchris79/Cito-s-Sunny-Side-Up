/**
 * Resolves the correct API URL for local development and distributed desktop builds (Tauri).
 *
 * - In `npm run dev`, the Vite dev server proxies /api/* to the Express server on
 *   the same origin, so relative URLs just work.
 * - In the Tauri desktop bundle, the frontend runs in a custom protocol
 *   (tauri:// or asset://) and cannot reach the dev server. Set
 *   `VITE_API_BASE_URL` in `.env.local` to a public URL that hosts the
 *   Express backend (Cloud Run, Fly.io, your VPS, etc.). If unset, the app
 *   falls back to same-origin which will fail in Tauri — see README for
 *   "Deploying the backend" instructions.
 */
export function getApiUrl(endpoint: string): string {
  const env = (import.meta as any).env || {};
  const cloudBase: string | undefined = env.VITE_API_BASE_URL;

  const isTauri = typeof window !== 'undefined' && (
    (window as any).__TAURI__ !== undefined ||
    window.location.protocol.startsWith('tauri') ||
    window.location.protocol.startsWith('asset')
  );

  if (isTauri && cloudBase) {
    return `${cloudBase.replace(/\/$/, '')}${endpoint}`;
  }

  // Dev server, web deploy, and Tauri-without-backend all use relative URLs.
  // The Tauri-without-backend case will surface a clear network error to the
  // user; the README tells them how to set VITE_API_BASE_URL.
  return endpoint;
}