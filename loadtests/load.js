import { runWorkloadIteration, setupBenchmarkData } from './common.js';

// Load profile at a stated arrival rate (not a VU count): LOAD_RATE workload iterations per second
// for LOAD_DURATION, whatever the latency. Each iteration is one realistic user journey from
// common.js. Budgets follow docs/slo.md.
const RATE = Number(__ENV.LOAD_RATE || 20);
const DURATION = __ENV.LOAD_DURATION || '2m';

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    steady_rate: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: Math.max(10, RATE * 2),
      maxVUs: Math.max(40, RATE * 6),
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    supplychainx_errors: ['rate<0.01'],
    http_req_duration: ['p(95)<400', 'p(99)<800'],
    // If the API cannot keep up with the stated rate, k6 drops iterations: that is a failure too.
    dropped_iterations: [`count<${Math.ceil(RATE * 2)}`],
  },
};

export function setup() {
  return setupBenchmarkData();
}

export default function (data) {
  runWorkloadIteration(data, { includeLogin: __ITER % 15 === 0, includeForecast: true });
}
