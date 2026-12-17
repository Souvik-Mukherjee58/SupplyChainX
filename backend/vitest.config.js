import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    isolate: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    exclude: ['node_modules/**', '.stryker-tmp/**', 'tests/integration-redis/**'],
    globalSetup: ['./tests/globalSetup.js'],
    setupFiles: ['./tests/setup.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'src/modules/**/service.js',
        'src/modules/**/*Service.js',
        'src/modules/**/delayPredictor.js',
      ],
      thresholds: {
        lines: 97,
      },
    },
  },
});
