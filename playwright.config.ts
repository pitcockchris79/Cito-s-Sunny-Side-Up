import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the Sunny Side Up smoke test.
 *
 * The test boots the local dev server in-process (via the webServer block)
 * so a fresh `npm run test:smoke` from a clone is a one-shot operation —
 * no manual setup needed.
 *
 * We use the system-installed Chromium (no Playwright browser download) to
 * keep the install footprint small. Override with PLAYWRIGHT_CHROMIUM_EXECUTABLE
 * if your Chromium lives elsewhere.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },

  use: {
    baseURL: 'http://127.0.0.1:3199',
    headless: true,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium',
    },
    screenshot: 'only-on-failure',
    video: 'off',
    trace: 'retain-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // No `webServer` block — start the dev server externally:
  //   PORT=3199 npm run dev &
  //   npm run test:smoke
  // This makes the test reliable in shell wrappers that SIGTERM long-running
  // child processes. CI can wrap the two commands in `npm-run-all` or a
  // shell script as needed.
});