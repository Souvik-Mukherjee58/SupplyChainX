import { runWorkloadIteration, setupBenchmarkData } from './common.js';

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  vus: 5,
  duration: '1m',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    supplychainx_errors: ['rate<0.01'],
    // Updated after baseline measurement per B2 rule (p95 <= 2x measured baseline)
    http_req_duration: ['p(95)<2000'],
  },
};

export function setup() {
  return setupBenchmarkData();
}

export default function (data) {
  runWorkloadIteration(data, { includeLogin: __ITER % 10 === 0, includeForecast: true });
}
