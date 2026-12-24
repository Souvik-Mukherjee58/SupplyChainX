// Purpose: G4. How the outbox relay's dispatch round scales with the number of tenants: 10, 1,000 and 10,000 tenants, almost all idle (history only: completed events, some parked in the dead-letter queue), 5 busy (500 pending events each). Prints the round latency and the documents and index keys each query examines (explain), recorded in docs/evidence/sde3-code/G4-*.txt; asserts the round's work does not grow with idle tenants.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { OutboxEvent } from '../../src/queues/models.js';
import { explainDispatchRound } from '../../src/queues/outboxExplain.repository.js';
import { queueRepository } from '../../src/queues/repository.js';

const BUSY_TENANTS = 5;
const PENDING_PER_BUSY = 500;
const PAGE = 25;
const ROUNDS = 15;

/** @param {number} tenants */
async function seed(tenants) {
  await OutboxEvent.deleteMany({});
  const base = Date.parse('2026-01-01T00:00:00Z');
  /** @type {any[]} */
  const docs = [];
  for (let t = 0; t < tenants; t += 1) {
    const orgId = new mongoose.Types.ObjectId();
    const busy = t < BUSY_TENANTS;
    // Idle tenants: history only. Two completed events each; every tenth has a dead-lettered one.
    for (let i = 0; i < 2; i += 1) {
      docs.push({
        orgId,
        eventType: 'test.echo',
        eventKey: `done-${t}-${i}`,
        aggregateKey: `inventory:${orgId}:p${i}:w1:low_stock`,
        status: 'COMPLETED',
        payload: {},
        createdAt: new Date(base + i),
      });
    }
    if (t % 10 === 9) {
      docs.push({
        orgId,
        eventType: 'test.echo',
        eventKey: `dlq-${t}`,
        aggregateKey: `inventory:${orgId}:pdlq:w1:anomaly_check`,
        status: 'DEAD_LETTER',
        payload: {},
        createdAt: new Date(base),
      });
    }
    if (busy) {
      for (let i = 0; i < PENDING_PER_BUSY; i += 1) {
        docs.push({
          orgId,
          eventType: 'test.echo',
          eventKey: `pending-${t}-${i}`,
          aggregateKey: `inventory:${orgId}:p${i}:w1:low_stock`,
          status: 'PENDING',
          payload: {},
          createdAt: new Date(base + 1000 + i),
        });
      }
    }
  }
  for (let i = 0; i < docs.length; i += 5000) {
    await OutboxEvent.insertMany(docs.slice(i, i + 5000), { ordered: false });
  }
  return docs.length;
}

/** Sum a stat over every stage of an explain output. @param {any} node @param {string} key */
function sumStat(node, key) {
  if (!node || typeof node !== 'object') return 0;
  let total = typeof node[key] === 'number' ? node[key] : 0;
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) total += v.reduce((a, x) => a + sumStat(x, key), 0);
    else if (v && typeof v === 'object') total += sumStat(v, key);
  }
  return total;
}

/** @param {number} tenants */
async function measure(tenants) {
  const rows = await seed(tenants);
  await queueRepository.findDispatchableOutbox(PAGE); // warm
  const samples = [];
  for (let i = 0; i < ROUNDS; i += 1) {
    const t0 = process.hrtime.bigint();
    await queueRepository.findDispatchableOutbox(PAGE);
    samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  samples.sort((a, b) => a - b);
  const plans = await explainDispatchRound(PAGE);
  return {
    tenants,
    rows,
    roundMsP50: Number((samples[Math.floor(ROUNDS / 2)] ?? 0).toFixed(2)),
    roundMsMax: Number((samples[ROUNDS - 1] ?? 0).toFixed(2)),
    queries: plans.map((p) => ({
      name: p.name,
      docsExamined: sumStat(p.explain, 'totalDocsExamined') + sumStat(p.explain, 'docsExamined'),
      keysExamined: sumStat(p.explain, 'totalKeysExamined') + sumStat(p.explain, 'keysExamined'),
      stages: [...new Set(JSON.stringify(p.explain).match(/"stage":"[A-Z_]+"/g) ?? [])].join(' '),
    })),
  };
}

describe('outbox dispatch round vs number of tenants (G4)', () => {
  it('measures 10, 1,000 and 10,000 tenants', async () => {
    const results = [];
    for (const tenants of [10, 1000, 10000]) results.push(await measure(tenants));
    process.stdout.write(`G4 dispatch scaling: ${JSON.stringify(results, null, 2)}\n`);
    const work = (/** @type {any} */ r) =>
      r.queries.reduce((a, /** @type {any} */ q) => a + q.docsExamined + q.keysExamined, 0);
    const [small, , large] = results;
    // The work of a round must not grow with idle tenants (G4): same busy load at 10 and 10,000.
    expect(work(large)).toBeLessThanOrEqual(work(small) * 1.5 + 50);
  }, 600_000);
});
