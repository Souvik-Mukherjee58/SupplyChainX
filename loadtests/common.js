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

export function runWorkloadIteration(data, { includeLogin = false, includeForecast = true } = {}) {
  let token = data.token;
  if (includeLogin) {
    const loginRes = http.post(
      `${BASE_URL}/auth/login`,
      JSON.stringify({ email: BENCH_EMAIL, password: BENCH_PASSWORD }),
      jsonHeaders(null)
    );
    trendLogin.add(loginRes.timings.duration);
    const loginOk = check(loginRes, { 'login ok': (r) => r.status === 200 });
    errorRate.add(!loginOk);
    if (loginOk) token = loginRes.json('data.accessToken');
  }

  const whId = data.warehouseIds[(__VU + __ITER) % data.warehouseIds.length];
  const supId = data.supplierIds[(__VU + __ITER) % data.supplierIds.length];
  const prodId = data.safeProductIds[(__VU + __ITER) % data.safeProductIds.length];

  // 1. Inventory balances paginated read
  const invRes = http.get(`${BASE_URL}/inventory/balances?page=1&limit=20`, jsonHeaders(token));
  trendInventoryList.add(invRes.timings.duration);
  errorRate.add(!check(invRes, { 'inventory list 200': (r) => r.status === 200 }));

  // 2. Dashboard summary aggregation
  const dashRes = http.get(`${BASE_URL}/dashboard/summary`, jsonHeaders(token));
  trendDashboard.add(dashRes.timings.duration);
  errorRate.add(!check(dashRes, { 'dashboard 200': (r) => r.status === 200 }));

  // 3. Stock movement transactional receipt write (every 2nd iter)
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
    trendStockMovement.add(movRes.timings.duration);
    errorRate.add(!check(movRes, { 'movement 201': (r) => r.status === 201 }));
  }

  // 4. Requisition draft create (every 3rd iter)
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
    trendRequisitionCreate.add(reqRes.timings.duration);
    errorRate.add(!check(reqRes, { 'requisition 201': (r) => r.status === 201 }));
  }

  // 5. Forecast demand RPC -> FastAPI ML service (every 4th iter)
  if (includeForecast && __ITER % 4 === 0) {
    const fcRes = http.post(
      `${BASE_URL}/forecast/demand`,
      JSON.stringify({ productId: prodId, warehouseId: whId, horizonDays: 14 }),
      jsonHeaders(token)
    );
    trendForecast.add(fcRes.timings.duration);
    errorRate.add(!check(fcRes, { 'forecast 200': (r) => r.status === 200 }));
  }

  sleep(0.1);
}
