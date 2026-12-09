import { defineConfig, devices } from '@playwright/test';

// E2E tests run against simulation mode only. They must never require hardware.
const AGENT_TOKEN = 'e2e-agent-token-0123456789abcdef';
const SERVER = 'http://127.0.0.1:4100';

export default defineConfig({
  testDir: './e2e',
  // Tests share one simulated machine; run them one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4200',
    trace: 'retain-on-failure',
    // Set when the browser build of the installed Playwright is not available (offline CI images).
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 950 } },
    },
    {
      // 16 inch laptop at 150 percent scaling (docs/design-migration.md): the shell must fit.
      name: 'laptop',
      testMatch: /workspace\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 680 } },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @envisix/server serve:source',
      url: `${SERVER}/api/health`,
      env: {
        ENVISIX_MACHINE_MODE: 'simulation',
        ENVISIX_LOG_LEVEL: 'warn',
        // Fresh state for every run.
        ENVISIX_DATABASE: ':memory:',
        ENVISIX_AGENT_TOKEN: AGENT_TOKEN,
      },
      reuseExistingServer: false,
    },
    {
      // Agent-Native app: workspace pages and chat, with the offline model (no AI provider in tests).
      command: 'pnpm --filter @envisix/agent dev',
      url: 'http://127.0.0.1:4200/prepare',
      timeout: 180_000,
      env: {
        PORT: '4200',
        ENVISIX_URL: SERVER,
        ENVISIX_AGENT_TOKEN: AGENT_TOKEN,
        AUTH_DISABLED: 'true',
        OPENAI_BASE_URL: `${SERVER}/api/offline-llm/v1`,
        OPENAI_API_KEY: AGENT_TOKEN,
        AGENT_NATIVE_OPENAI_DEFAULT_MODEL: 'envisix-offline',
        DATABASE_URL: `pglite:./data/e2e-${Date.now()}`,
      },
      reuseExistingServer: false,
    },
  ],
});
