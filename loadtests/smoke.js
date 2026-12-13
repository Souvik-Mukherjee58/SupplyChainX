import { runWorkloadIteration, setupBenchmarkData } from './common.js';

const SMOKE_MODE = (__ENV.K6_SMOKE_MODE || 'strict').toLowerCase();
const DURATION_THRESHOLD = SMOKE_MODE === 'pr' ? ['p(99)<1500'] : ['p(95)<235'];

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    warmup: {
      executor: 'constant-vus',
      vus: 2,
      duration: '15s',
      startTime: '0s',
      exec: 'warmupIter',
      tags: { phase: 'warmup' },
    },
    steady: {
      executor: 'constant-vus',
      vus: 5,
      duration: '1m',
      startTime: '15s',
      exec: 'steadyIter',
      tags: { phase: 'steady' },
    },
  },
  thresholds: {
    'http_req_failed{phase:steady}': ['rate<0.01'],
    supplychainx_errors: ['rate<0.01'],
    // Main-branch benchmark keeps strict p95 < 235ms; shared CI runner PR smoke enforces error-rate + p99 budget (ADR-016).
    'http_req_duration{phase:steady}': DURATION_THRESHOLD,
  },
};

export function setup() {
  return setupBenchmarkData();
}

export function warmupIter(data) {
  runWorkloadIteration(data, {
    includeLogin: true,
    includeForecast: true,
    recordMetrics: false,
  });
}

export function steadyIter(data) {
  runWorkloadIteration(data, {
    includeLogin: __ITER % 10 === 0,
    includeForecast: true,
    recordMetrics: true,
  });
}
