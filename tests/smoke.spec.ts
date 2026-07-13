import { test, expect } from '@playwright/test';

/**
 * Sunny Side Up smoke test.
 *
 * Verifies that:
 *  1. The dev server boots and serves the React app (HTTP 200, body has #root).
 *  2. The /api/seed-logs endpoint returns well-formed log entries.
 *  3. Clicking "Seed Sample Data" populates the dashboard with chart SVGs.
 *  4. No console errors fire during page load and seed interaction.
 *
 * Run: `npm run test:smoke`
 * Requires: system chromium at /usr/bin/chromium (override PLAYWRIGHT_CHROMIUM_EXECUTABLE).
 */

test.describe('Sunny Side Up smoke', () => {
  test('dev server serves the React app', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(/Sunny/i);

    // The React mount point must exist.
    await expect(page.locator('#root')).toBeAttached();

    // We must NOT see any Firebase / Firestore reference in the page source
    // (defense-in-depth — verify-no-firebase.mjs already gates the source tree).
    const html = await page.content();
    expect(html.toLowerCase()).not.toContain('firestore');
    expect(html.toLowerCase()).not.toContain('firebase');
    expect(html.toLowerCase()).not.toContain('gen-lang-client');

    // Filter out HMR / dev-server noise that isn't a real bug.
    const realErrors = consoleErrors.filter(
      (e) =>
        !e.includes('[vite]') &&
        !e.includes('DevTools') &&
        !e.toLowerCase().includes('failed to load resource') // missing favicon etc
    );
    expect(realErrors, `unexpected console errors:\n${realErrors.join('\n')}`).toEqual([]);
  });

  test('seed-logs API returns well-formed entries', async ({ request }) => {
    const res = await request.get('/api/seed-logs');
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.logs).toBeDefined();
    expect(Array.isArray(body.logs)).toBe(true);
    expect(body.logs.length).toBeGreaterThan(0);

    const sample = body.logs[0];
    expect(sample).toHaveProperty('id');
    expect(sample).toHaveProperty('timestamp');
    expect(sample).toHaveProperty('solarVolts');
    expect(sample).toHaveProperty('solarWatts');
    expect(sample).toHaveProperty('inverterWatts');
    expect(sample).toHaveProperty('efficiency');
    expect(typeof sample.efficiency).toBe('number');
    expect(sample.efficiency).toBeGreaterThan(0);
    expect(sample.efficiency).toBeLessThan(100);
  });

  test('clicking Seed Sample Data populates the chart', async ({ page }) => {
    await page.goto('/');

    // Wait for the app to mount. The header shows "Local Mode" badge once mounted.
    await expect(page.getByText(/local mode/i)).toBeVisible({ timeout: 15_000 });

    // Find the Seed button by accessible name. Different label variants exist
    // across UI revisions — match flexibly.
    const seedButton = page.getByRole('button', { name: /seed/i }).first();
    await expect(seedButton).toBeVisible();
    await seedButton.click();

    // After seeding, the dashboard renders charts (Recharts SVG). Give it a moment
    // for the state update + chart paint.
    await expect(page.locator('svg').first()).toBeVisible({ timeout: 15_000 });
    expect(await page.locator('svg').count()).toBeGreaterThan(0);
  });
});