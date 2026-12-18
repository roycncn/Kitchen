import { defineConfig } from '@playwright/test';
process.env.NO_PROXY = [process.env.NO_PROXY, '127.0.0.1', 'localhost'].filter(Boolean).join(',');
process.env.no_proxy = process.env.NO_PROXY;
export default defineConfig({
  testDir: 'tests',
  workers: 1,
  fullyParallel: false,
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:5180',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
    viewport: { width: 1440, height: 1100 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command:
      'HOST=127.0.0.1 PORT=5180 KITCHEN_DATA_DIR=/tmp/flow-kitchen-e2e npm run start -w @flow-kitchen/demo',
    url: 'http://127.0.0.1:5180/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
