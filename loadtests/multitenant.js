// Multi-tenant ramp to find the breaking point (Phase 5). Not a CI gate: the strict gate stays
// loadtests/smoke.js. TENANTS tenants each get a warehouse and a stocked product; every iteration
// picks a tenant and lists balances, records an issue (which writes outbox events) and loads the
// dashboard. The arrival rate rises in steps; each step is a separate scenario, so the summary
// gives p95/p99/error rate per step, and the breaking point is the first step that misses the SLO
// (p95 < 400 ms, p99 < 800 ms, errors < 1%: docs/slo.md). Results: docs/perf/multitenant-ramp.md.
import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.API_BASE_URL || 'http://localhost:4000/api/v1';
const TENANTS = Number(__ENV.TENANTS || 10);
const STEPS = (__ENV.STEPS || '5,10,20,40,80').split(',').map(Number);
const STEP_SECONDS = Number(__ENV.STEP_SECONDS || 30);

const scenarios = {};
const thresholds = {};
STEPS.forEach((rate, i) => {
  const name = `rate_${rate}`;
  scenarios[name] = {
    executor: 'constant-arrival-rate',
    rate,
    timeUnit: '1s',
    duration: `${STEP_SECONDS}s`,
    startTime: `${i * STEP_SECONDS}s`,
    preAllocatedVUs: Math.max(10, rate * 2),
    maxVUs: Math.max(20, rate * 6),
  };
  // Reported per step; not aborting, so every step runs and the summary shows where it breaks.
  thresholds[`http_req_duration{scenario:${name}}`] = ['p(95)<400', 'p(99)<800'];
  thresholds[`http_req_failed{scenario:${name}}`] = ['rate<0.01'];
  thresholds[`dropped_iterations{scenario:${name}}`] = ['count<1'];
});

export const options = {
  scenarios,
  thresholds,
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  setupTimeout: '120s',
};

const json = (token) => ({
  headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  },
});

function createTenant(i) {
  const stamp = `${Date.now()}-${i}`;
  const reg = http.post(
    `${BASE_URL}/auth/register`,
    JSON.stringify({
      orgName: `Ramp Tenant ${stamp}`,
      name: 'Ramp Owner',
      email: `ramp-${stamp}@synthetic.local`,
      password: 'StrongPassword123!',
    }),
    json(null)
  );
  const token = reg.json('data.accessToken');
  const wh = http.post(
    `${BASE_URL}/warehouses`,
    JSON.stringify({
      code: `WH-${i}`,
      name: `Ramp Hub ${i}`,
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 10000000,
    }),
    json(token)
  );
  const prod = http.post(
    `${BASE_URL}/products`,
    JSON.stringify({
      sku: `RAMP-${i}`,
      name: 'Ramp Part',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 0,
      safetyStock: 0,
    }),
    json(token)
  );
  const ids = { warehouseId: wh.json('data._id'), productId: prod.json('data._id') };
  http.post(
    `${BASE_URL}/inventory/movements`,
    JSON.stringify({ type: 'receipt', ...ids, quantity: 1000000, unitCostPaise: 100 }),
    json(token)
  );
  return { token, ...ids };
}

export function setup() {
  return { tenants: Array.from({ length: TENANTS }, (_, i) => createTenant(i)) };
}

export default function (data) {
  const t = data.tenants[(__VU + __ITER) % data.tenants.length];
  const list = http.get(`${BASE_URL}/inventory/balances?page=1&limit=20`, json(t.token));
  const move = http.post(
    `${BASE_URL}/inventory/movements`,
    JSON.stringify({
      type: 'issue',
      productId: t.productId,
      warehouseId: t.warehouseId,
      quantity: 1,
    }),
    json(t.token)
  );
  const dash = http.get(`${BASE_URL}/dashboard/summary`, json(t.token));
  check(list, { 'balances 200': (r) => r.status === 200 });
  check(move, { 'movement 201': (r) => r.status === 201 });
  check(dash, { 'dashboard 200': (r) => r.status === 200 });
}
