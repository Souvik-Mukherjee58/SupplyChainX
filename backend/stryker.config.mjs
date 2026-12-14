/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.unit.config.js',
  },
  mutate: [
    'src/utils/money.js',
    'src/utils/pagination.js',
    'src/modules/procurement/schema.js',
    'src/modules/inventory/movementMath.js',
  ],
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: {
    fileName: 'reports/mutation/mutation.json',
  },
  coverageAnalysis: 'perTest',
  incremental: true,
  incrementalFile: 'reports/mutation/stryker-incremental.json',
  thresholds: {
    high: 85,
    low: 80,
    break: 85,
  },
  concurrency: 2,
};
