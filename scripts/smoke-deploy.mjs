#!/usr/bin/env node
// Purpose: Post-deploy smoke test hitting health and auth endpoints against a live base URL.
/**
 * Post-deploy smoke verification script for SupplyChainX AI.
 * Usage: BASE_URL=https://api.example.com node scripts/smoke-deploy.mjs
 */

const baseUrl = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');
const apiBase = `${baseUrl}/api/v1`;

async function assertJson(path, init = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `${init.method || 'GET'} ${path} failed (${res.status}): ${JSON.stringify(body)}`
    );
  }
  return body;
}

async function main() {
  process.stdout.write(`Smoke checking SupplyChainX at ${baseUrl}\n`);

  const health = await assertJson('/health');
  if (health?.data?.status !== 'ok') throw new Error('Unexpected /health payload');
  process.stdout.write('PASS /health\n');

  const ready = await assertJson('/ready');
  if (ready?.data?.status !== 'ready') throw new Error('Unexpected /ready payload');
  process.stdout.write(`PASS /ready (${JSON.stringify(ready.data.checks)})\n`);

  let token = '';
  if (process.env.SMOKE_EMAIL && process.env.SMOKE_PASSWORD) {
    const login = await assertJson('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: process.env.SMOKE_EMAIL,
        password: process.env.SMOKE_PASSWORD,
      }),
    });
    token = login.data.accessToken;
    process.stdout.write('PASS /api/v1/auth/login (existing account)\n');
  } else {
    const email = `smoke-${Date.now()}@synthetic.local`;
    const reg = await assertJson('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `Deploy Smoke Org ${Date.now()}`,
        name: 'Smoke Verifier',
        email,
        password: 'SmokePassword123!',
      }),
    });
    token = reg.data.accessToken;
    process.stdout.write(`PASS /api/v1/auth/register (${email})\n`);
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const dash = await assertJson('/api/v1/dashboard/summary', { headers });
  if (!dash?.success) throw new Error('Dashboard check failed');
  process.stdout.write('PASS /api/v1/dashboard/summary\n');

  const prods = await fetch(`${apiBase}/products?limit=1`, {
    headers,
    signal: AbortSignal.timeout(10000),
  });
  if (!prods.ok) throw new Error(`Products check failed (${prods.status})`);
  process.stdout.write('PASS /api/v1/products\n');
  process.stdout.write('ALL POST-DEPLOY SMOKE CHECKS PASSED\n');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
