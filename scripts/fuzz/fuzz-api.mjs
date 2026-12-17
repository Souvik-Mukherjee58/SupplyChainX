#!/usr/bin/env node
/**
 * Purpose: Fuzz every list and filter query parameter of a running API and fail on any 5xx.
 *
 * Usage: `node scripts/fuzz/fuzz-api.mjs [baseUrl]` (default http://localhost:4000). It registers a
 * fresh synthetic org, then for every GET route in docs/openapi.json without path parameters sends
 * each declared query parameter (and some undeclared ones) every adversarial value below, plus
 * seeded random combinations. Prints a status histogram and every 5xx; exits 1 if there was one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = (process.argv[2] || process.env.FUZZ_BASE_URL || 'http://localhost:4000').replace(
  /\/$/,
  ''
);
const SEED = 20261217;
const COMBOS_PER_ROUTE = 60;

/** Values aimed at parsers: numbers, dates, ids, cursors, regex, encodings, sizes. */
export const PAYLOADS = [
  '',
  ' ',
  '0',
  '-1',
  '1.5',
  '1e309',
  '-1e309',
  '9'.repeat(400),
  'NaN',
  'Infinity',
  '-0',
  '0x1F',
  '0b101',
  '١٢٣', // Arabic-Indic digits
  '１２３', // full-width digits
  '²³',
  '٢٠٢٦-٠١-٠١',
  '2026-13-45',
  '2026-02-30T25:61:61Z',
  '0000-00-00',
  '275761-01-01',
  '-271821-04-20',
  '9999-12-31T23:59:59.999999999Z',
  'null',
  'undefined',
  'true',
  '[]',
  '{}',
  '{"$gt":""}',
  "'; DROP TABLE x; --",
  '$where',
  '.*',
  '(',
  '[',
  '\\',
  '(a+)+$',
  '(.*a){25}',
  '%00',
  '\u0000',
  '￿',
  '😀'.repeat(50),
  'a'.repeat(5000),
  '../../etc/passwd',
  'ffffffffffffffffffffffff',
  'zzzzzzzzzzzzzzzzzzzzzzzz',
  '000000000000000000000000',
  '65f0c0ffee0000000000000g',
  'eyJpZCI6IiJ9', // base64 {"id":""}
  'eyJpZCI6ImEiLCJzb3J0S2V5Ijp0cnVlfQ', // base64url {"id":"a","sortKey":true}
  '!!!not-base64!!!',
  Buffer.from('x'.repeat(3000)).toString('base64url'),
];

/** Extra query shapes that are not plain values. */
const RAW_SHAPES = [
  (/** @type {string} */ p) => `${p}=a&${p}=b`,
  (/** @type {string} */ p) => `${p}[]=1&${p}[]=2`,
  (/** @type {string} */ p) => `${p}[$gt]=`,
  (/** @type {string} */ p) => `${p}[$ne]=x`,
  (/** @type {string} */ p) => `${p}[__proto__][polluted]=1`,
  (/** @type {string} */ p) => `${encodeURIComponent(p)}%00=1`,
  (/** @type {string} */ p) => `${p}=%ED%A0%80`, // lone surrogate as UTF-8 bytes
  (/** @type {string} */ p) => `${p}=%C0%AF`, // overlong encoding
  (/** @type {string} */ p) => `${p}=%`,
  (/** @type {string} */ p) => `${p}=%zz`,
];
const UNDECLARED = [
  'cursor',
  'sort',
  '$where',
  '__proto__[x]',
  'constructor[prototype][y]',
  'limit[$gt]',
];

/** Mulberry32: small seeded PRNG so a failing combination can be reproduced. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function register() {
  const res = await fetch(`${BASE}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orgName: 'Fuzz Org',
      name: 'Fuzz Owner',
      email: `fuzz-${Date.now()}@fuzz.test`,
      password: 'StrongPassword123!',
    }),
  });
  const body = await res.json();
  if (!body?.data?.accessToken) throw new Error(`register failed: ${res.status}`);
  return body.data.accessToken;
}

function routes() {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'openapi.json'), 'utf8'));
  return Object.entries(doc.paths)
    .filter(([p, ops]) => ops.get && !p.includes('{') && p.startsWith('/api/'))
    .map(([p, ops]) => ({
      path: p,
      params: (ops.get.parameters || []).filter((x) => x.in === 'query').map((x) => x.name),
    }));
}

async function main() {
  const token = await register();
  const rand = rng(SEED);
  /** @type {Map<number, number>} */
  const histogram = new Map();
  /** @type {string[]} */
  const failures = [];
  let sent = 0;

  /** @param {string} url */
  const hit = async (url) => {
    sent += 1;
    let status = 0;
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      await res.arrayBuffer();
      status = res.status;
    } catch {
      status = -1; // connection dropped: count as a failure too
    }
    histogram.set(status, (histogram.get(status) ?? 0) + 1);
    if (status >= 500 || status === -1) failures.push(`${status} GET ${url.slice(BASE.length)}`);
  };

  for (const route of routes()) {
    const params = [...route.params, ...UNDECLARED];
    for (const param of params) {
      for (const value of PAYLOADS) {
        await hit(`${BASE}${route.path}?${encodeURIComponent(param)}=${encodeURIComponent(value)}`);
      }
      for (const shape of RAW_SHAPES) await hit(`${BASE}${route.path}?${shape(param)}`);
    }
    for (let i = 0; i < COMBOS_PER_ROUTE; i += 1) {
      const qs = route.params
        .filter(() => rand() < 0.6)
        .map(
          (p) => `${p}=${encodeURIComponent(PAYLOADS[Math.floor(rand() * PAYLOADS.length)] ?? '')}`
        )
        .join('&');
      await hit(`${BASE}${route.path}?${qs}`);
    }
  }

  const sorted = [...histogram.entries()].sort((a, b) => a[0] - b[0]);
  console.log(`fuzz target ${BASE}, seed ${SEED}, ${routes().length} routes, ${sent} requests`);
  for (const [status, count] of sorted) console.log(`  ${status}: ${count}`);
  console.log(`5xx or dropped: ${failures.length}`);
  for (const f of failures.slice(0, 200)) console.log(`  ${f}`);
  if (failures.length > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(2);
  });
}
