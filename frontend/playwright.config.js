import { defineConfig } from '@playwright/test';

const external = Boolean(process.env.E2E_USE_EXTERNAL_SERVERS);
const mlPython =
  process.env.ML_PYTHON ||
  (process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : 'python3');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: process.env.CI ? 4 : 2,
  timeout: 90000,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    headless: true,
  },
  ...(external
    ? {}
    : {
        webServer: [
          {
            command: `${mlPython} -m uvicorn app.main:app --host 127.0.0.1 --port 8000`,
            cwd: '../ml-service',
            env: {
              ...process.env,
              ML_INTERNAL_TOKEN: 'e2e-ml-internal-token',
              ML_REGISTRY_DIR: './registry',
            },
            url: 'http://127.0.0.1:8000/health',
            reuseExistingServer: !process.env.CI,
            timeout: 60000,
          },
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
