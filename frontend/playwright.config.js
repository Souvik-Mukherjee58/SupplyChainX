import { defineConfig } from '@playwright/test';

const external = Boolean(process.env.E2E_USE_EXTERNAL_SERVERS);

export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    headless: true,
  },
  ...(external
    ? {}
    : {
        webServer: [
          {
            command: 'node ../backend/tests/e2e-server.js',
            url: 'http://localhost:4000/ready',
            reuseExistingServer: !process.env.CI,
            timeout: 60000,
          },
          {
            command: 'npm run dev -- --port 5173',
            url: 'http://localhost:5173',
            reuseExistingServer: !process.env.CI,
            timeout: 30000,
          },
        ],
      }),
});
