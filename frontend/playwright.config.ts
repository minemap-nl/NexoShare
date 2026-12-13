import { defineConfig, devices } from '@playwright/test';

/**
 * UI E2E against Vite. API calls are mocked in specs so tests stay green without Postgres.
 * Optional: set E2E_API_URL to exercise a live backend for header/CSP checks.
 */
export default defineConfig({
    testDir: './e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    workers: process.env.CI ? 1 : undefined,
    reporter: 'list',
    timeout: 60_000,
    use: {
        baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:5173',
        trace: 'on-first-retry',
        ...devices['Desktop Chrome'],
        // Prefer system Chrome so CI/dev machines need no Playwright browser download.
        channel: process.env.PW_CHANNEL || 'chrome',
    },
    webServer: process.env.E2E_BASE_URL
        ? undefined
        : {
              command: 'npm run dev -- --host 127.0.0.1 --port 5173',
              url: 'http://127.0.0.1:5173',
              reuseExistingServer: !process.env.CI,
              timeout: 120_000,
          },
});
