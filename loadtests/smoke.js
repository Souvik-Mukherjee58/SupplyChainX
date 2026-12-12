import { runWorkloadIteration, setupBenchmarkData } from './common.js';

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  vus: 5,
  duration: '1m',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    supplychainx_errors: ['rate<0.01'],
    // Set strictly <= 2x measured post-B3 baseline p95 (2 * 117.26ms = 234.52ms -> 235ms)
    http_req_duration: ['p(95)<235'],
  },
};

export function setup() {
  return setupBenchmarkData();
}

export default function (data) {
  runWorkloadIteration(data, { includeLogin: __ITER % 10 === 0, includeForecast: true });
}
