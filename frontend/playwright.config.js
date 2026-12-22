import { defineConfig } from '@playwright/test';
import { E2E_API_ORIGIN, E2E_ML_ORIGIN, E2E_PORTS, E2E_WEB_ORIGIN } from './e2e/ports.js';

const external = Boolean(process.env.E2E_USE_EXTERNAL_SERVERS);
// Reusing whatever already answers on a port is opt-in: by default a port already in use is an
// error, so e2e never silently runs against (and writes into) a Compose stack.
const reuse = process.env.E2E_REUSE_SERVERS === '1';
const mlPython =
  process.env.ML_PYTHON ||
  (process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : 'python3');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: process.env.CI ? 4 : 2,
  timeout: 90000,
  use: {
    baseURL: process.env.E2E_BASE_URL || E2E_WEB_ORIGIN,
    headless: true,
  },
  ...(external
    ? {}
    : {
        webServer: [
          {
            command: `${mlPython} -m uvicorn app.main:app --host 127.0.0.1 --port ${E2E_PORTS.ml}`,
            cwd: '../ml-service',
            env: {
              ...process.env,
              ML_INTERNAL_TOKEN: 'e2e-ml-internal-token',
              ML_REGISTRY_DIR: './registry',
            },
            url: `${E2E_ML_ORIGIN}/health`,
            reuseExistingServer: reuse,
            timeout: 60000,
          },
          {
            command: 'node ../backend/tests/e2e-server.js',
            env: {
              ...process.env,
              E2E_API_PORT: String(E2E_PORTS.api),
              E2E_WEB_ORIGIN,
              E2E_ML_URL: E2E_ML_ORIGIN,
            },
            // An endpoint only the e2e server has: a Compose API on the same port is never "ready".
            url: `${E2E_API_ORIGIN}/api/v1/__e2e/ping`,
            reuseExistingServer: reuse,
            timeout: 60000,
          },
          {
            command: `npm run dev -- --port ${E2E_PORTS.web} --strictPort`,
            env: { ...process.env, VITE_API_URL: `${E2E_API_ORIGIN}/api/v1` },
            url: E2E_WEB_ORIGIN,
            reuseExistingServer: reuse,
            timeout: 30000,
          },
        ],
      }),
});
