import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    isolate: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    // The Redis suite runs too whenever REDIS_URL is set (CI's backend-tests job has a Redis
    // service), so whole-source coverage includes the worker and pub/sub paths.
    exclude: [
      'node_modules/**',
      '.stryker-tmp/**',
      // Timing budgets run uninstrumented through vitest.perf.config.js.
      'tests/perf/**',
      ...(process.env['REDIS_URL'] ? [] : ['tests/integration-redis/**']),
    ],
    globalSetup: ['./tests/globalSetup.js'],
    setupFiles: ['./tests/setup.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.js'],
      thresholds: {
        // 97 over all of src with the Redis suite (CI sets REDIS_URL); 95 for the default suite alone.
        lines: process.env['REDIS_URL'] ? 97 : 95,
        'src/modules/**/service.js': { lines: 97 },
        'src/modules/**/*Service.js': { lines: 97 },
        'src/modules/**/delayPredictor.js': { lines: 97 },
      },
    },
  },
});
