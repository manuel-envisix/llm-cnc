import { defineConfig, devices } from '@playwright/test';

// E2E tests run against simulation mode only. They must never require hardware.
export default defineConfig({
  testDir: './e2e',
  // Tests share one simulated machine; run them one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 950 } },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @envisix/server serve:source',
      url: 'http://127.0.0.1:4100/api/health',
      env: {
        ENVISIX_MACHINE_MODE: 'simulation',
        ENVISIX_LOG_LEVEL: 'warn',
        // Fresh state for every run.
        ENVISIX_DATABASE: ':memory:',
      },
      reuseExistingServer: false,
    },
    {
      command: 'pnpm --filter @envisix/web dev',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
