import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

const port = 18182;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:' + port,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
  },
  webServer: {
    command: 'node ../backend/dist/main.js',
    cwd: resolve(import.meta.dirname),
    url: 'http://127.0.0.1:' + port + '/api/health',
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      APP_MODE: 'mock',
      DATA_MODE: 'mock',
      AI_MODE: 'mock',
      DB_MODE: 'memory',
      SECRETS_PROVIDER: 'env',
      NODE_ENV: 'test',
      ENABLE_DEMO_USER: 'true',
      DEMO_USER_EMAIL: 'demo@example.com',
      DEMO_USER_PASSWORD: 'FxDemo12345!',
      PORT: String(port),
      ENABLED_MODULES: 'fx,crypto',
    },
  },
});
