/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.unit.config.js',
  },
  mutate: [
    'src/domain/*.js',
    'src/utils/money.js',
    'src/utils/pagination.js',
    'src/integrations/mlFeatureMath.js',
    'src/modules/procurement/schema.js',
    'src/modules/inventory/movementMath.js',
    'src/modules/shipments/carrierTransitions.js',
    'src/modules/shipments/shipmentStateMachine.js',
  ],
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: {
    fileName: 'reports/mutation/mutation.json',
  },
  coverageAnalysis: 'perTest',
  // Full runs only: incremental reuse kept stale results for static (module-level) mutants
  // (docs/quality/mutation-survivors.md).
  incremental: false,
  thresholds: {
    high: 97,
    low: 95,
    break: 95,
  },
  concurrency: 2,
};
