import { runWorkloadIteration, setupBenchmarkData } from './common.js';

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  stages: [
    { duration: '20s', target: 15 },
    { duration: '25s', target: 35 },
    { duration: '25s', target: 60 },
    { duration: '25s', target: 90 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: true }],
    http_req_duration: [{ threshold: 'p(95)<1000', abortOnFail: false }],
  },
};

export function setup() {
  return setupBenchmarkData();
}

export default function (data) {
  runWorkloadIteration(data, { includeLogin: __ITER % 20 === 0, includeForecast: true });
}
