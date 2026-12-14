import { runWorkloadIteration, setupBenchmarkData } from './common.js';

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  stages: [
    { duration: '20s', target: 15 },
    { duration: '1m20s', target: 15 },
    { duration: '20s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    supplychainx_errors: ['rate<0.01'],
  },
};

export function setup() {
  return setupBenchmarkData();
}

export default function (data) {
  runWorkloadIteration(data, { includeLogin: __ITER % 15 === 0, includeForecast: true });
}
