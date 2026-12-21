import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

export const BASE_URL = __ENV.API_BASE_URL || 'http://api:4000/api/v1';
export const BENCH_EMAIL = __ENV.BENCHMARK_EMAIL || 'loadtest@synthetic.local';
export const BENCH_PASSWORD = __ENV.BENCHMARK_PASSWORD || 'LoadBenchmark123!';

export const errorRate = new Rate('supplychainx_errors');
export const trendLogin = new Trend('ep_login_ms', true);
export const trendInventoryList = new Trend('ep_inventory_list_ms', true);
export const trendStockMovement = new Trend('ep_stock_movement_ms', true);
export const trendRequisitionCreate = new Trend('ep_requisition_create_ms', true);
export const trendDashboard = new Trend('ep_dashboard_summary_ms', true);
export const trendForecast = new Trend('ep_forecast_demand_ms', true);

/** Print a failed request's status and body, so a rare failure in CI can be diagnosed. */
function reportFailure(label, res) {
  console.warn(`k6 ${label} failed: status=${res.status} body=${String(res.body).slice(0, 300)}`);
}

function jsonHeaders(token, extra = {}) {
  return {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    },
  };
}

function loginOnce() {
  const res = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: BENCH_EMAIL, password: BENCH_PASSWORD }),
    jsonHeaders(null)
  );
  trendLogin.add(res.timings.duration);
  const ok = check(res, { 'login 200': (r) => r.status === 200 });
  errorRate.add(!ok);
  if (!ok) {
    throw new Error(`k6 login failed: status=${res.status} body=${res.body}`);
  }
  return res.json('data.accessToken');
}

export function setupBenchmarkData() {
  const token = loginOnce();
  const headers = jsonHeaders(token);

  const whRes = http.get(`${BASE_URL}/warehouses?page=1&limit=10`, headers);
  const supRes = http.get(`${BASE_URL}/suppliers?page=1&limit=10`, headers);
  const prodRes = http.get(`${BASE_URL}/products?page=1&limit=50`, headers);

  const warehouses = whRes.json('data') || [];
  const suppliers = supRes.json('data') || [];
  const products = prodRes.json('data') || [];

  if (!warehouses.length || !suppliers.length || !products.length) {
    throw new Error('Benchmark org missing master data; run backend/scripts/seedLoadOrg.js first');
  }

  return {
    token,
    warehouseIds: warehouses.map((w) => w._id),
    supplierIds: suppliers.map((s) => s._id),
    // Skip products with mod-12 low-stock balances to guarantee >=5000 stock for load writes
    safeProductIds: products.slice(2, 22).map((p) => p._id),
  };
}

export function runWorkloadIteration(
  data,
  { includeLogin = false, includeForecast = true, recordMetrics = true } = {}
) {
  let token = data.token;
  if (includeLogin) {
    const loginRes = http.post(
      `${BASE_URL}/auth/login`,
      JSON.stringify({ email: BENCH_EMAIL, password: BENCH_PASSWORD }),
      jsonHeaders(null)
    );
    const loginOk = check(loginRes, { 'login ok': (r) => r.status === 200 });
    if (recordMetrics) {
      trendLogin.add(loginRes.timings.duration);
      errorRate.add(!loginOk);
    }
    if (loginOk) token = loginRes.json('data.accessToken');
  }

  const whId = data.warehouseIds[(__VU + __ITER) % data.warehouseIds.length];
  const supId = data.supplierIds[(__VU + __ITER) % data.supplierIds.length];
  const prodId = data.safeProductIds[(__VU + __ITER) % data.safeProductIds.length];

  const invRes = http.get(`${BASE_URL}/inventory/balances?page=1&limit=20`, jsonHeaders(token));
  const invOk = check(invRes, { 'inventory list 200': (r) => r.status === 200 });
  if (!invOk) reportFailure('inventory list', invRes);
  if (recordMetrics) {
    trendInventoryList.add(invRes.timings.duration);
    errorRate.add(!invOk);
  }

  const dashRes = http.get(`${BASE_URL}/dashboard/summary`, jsonHeaders(token));
  const dashOk = check(dashRes, { 'dashboard 200': (r) => r.status === 200 });
  if (!dashOk) reportFailure('dashboard', dashRes);
  if (recordMetrics) {
    trendDashboard.add(dashRes.timings.duration);
    errorRate.add(!dashOk);
  }

  if (__ITER % 2 === 0) {
    const movRes = http.post(
      `${BASE_URL}/inventory/movements`,
      JSON.stringify({
        type: 'receipt',
        productId: prodId,
        warehouseId: whId,
        quantity: 1,
        unitCostPaise: 500,
        notes: 'synthetic k6 benchmark receipt',
      }),
      jsonHeaders(token, { 'Idempotency-Key': `k6-mov-${__VU}-${__ITER}-${Date.now()}` })
    );
    const movOk = check(movRes, { 'movement 201': (r) => r.status === 201 });
    if (!movOk) reportFailure('movement', movRes);
    if (recordMetrics) {
      trendStockMovement.add(movRes.timings.duration);
      errorRate.add(!movOk);
    }
  }

  if (__ITER % 3 === 0) {
    const reqRes = http.post(
      `${BASE_URL}/procurement/requisitions`,
      JSON.stringify({
        warehouseId: whId,
        supplierId: supId,
        notes: 'synthetic k6 benchmark req',
        items: [{ productId: prodId, quantity: 5 }],
      }),
      jsonHeaders(token, { 'Idempotency-Key': `k6-req-${__VU}-${__ITER}-${Date.now()}` })
    );
    const reqOk = check(reqRes, { 'requisition 201': (r) => r.status === 201 });
    if (!reqOk) reportFailure('requisition', reqRes);
    if (recordMetrics) {
      trendRequisitionCreate.add(reqRes.timings.duration);
      errorRate.add(!reqOk);
    }
  }

  if (includeForecast && __ITER % 4 === 0) {
    const fcRes = http.post(
      `${BASE_URL}/forecast/demand`,
      JSON.stringify({ productId: prodId, warehouseId: whId, horizonDays: 14 }),
      jsonHeaders(token)
    );
    const fcOk = check(fcRes, { 'forecast 200': (r) => r.status === 200 });
    if (!fcOk) reportFailure('forecast', fcRes);
    if (recordMetrics) {
      trendForecast.add(fcRes.timings.duration);
      errorRate.add(!fcOk);
    }
  }

  sleep(0.1);
}
