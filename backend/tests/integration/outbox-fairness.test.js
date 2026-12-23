// Purpose: Multi-tenant fairness of the outbox relay: one tenant's large backlog must not hold back another tenant's events, and each poll's queries are index-backed and bounded by the page size, not by the size of the backlog (proved with explain() on the real MongoDB replica set).
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { OutboxEvent } from '../../src/queues/models.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';
import { dispatchableQueries, queueRepository } from '../../src/queues/repository.js';

const PAGE = 25;

/** A queue double that records the orgs of what was enqueued, in order. */
function recordingQueue() {
  /** @type {string[]} */
  const orgs = [];
  return {
    orgs,
    async add(/** @type {string} */ _name, /** @type {{ orgId: string }} */ data) {
      orgs.push(data.orgId);
      return {};
    },
  };
}

/**
 * @param {mongoose.Types.ObjectId} orgId
 * @param {number} count one event per aggregate
 * @param {number} startMs createdAt of the first event
 */
async function backlog(orgId, count, startMs) {
  await OutboxEvent.insertMany(
    Array.from({ length: count }, (_, i) => ({
      orgId,
      eventType: 'test.echo',
      eventKey: `e-${orgId}-${i}`,
      aggregateKey: `inventory:${orgId}:p${i}:w1:low_stock`,
      status: 'PENDING',
      payload: {},
      createdAt: new Date(startMs + i * 1000),
    }))
  );
}

/** Every stage of a winning plan, flattened. */
function stages(/** @type {any} */ plan) {
  /** @type {any[]} */
  const out = [];
  const walk = (/** @type {any} */ node) => {
    if (!node || typeof node !== 'object') return;
    if (node.stage) out.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === 'object') walk(value);
    }
  };
  walk(plan);
  return out;
}

describe('outbox relay fairness across tenants', () => {
  it('a tenant with one event is dispatched in the first poll despite another tenant’s 500-event backlog', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const start = Date.parse('2026-03-01T00:00:00Z');
    await backlog(a, 500, start); // all older than B's event
    await backlog(b, 1, start + 600_000);

    const queue = recordingQueue();
    const dispatched = await dispatchOutboxEvents({ queue, limit: PAGE });

    expect(dispatched).toBe(PAGE);
    expect(queue.orgs).toContain(String(b));
    // Round-robin: B is served in the first round, not after A's page fills.
    expect(queue.orgs.indexOf(String(b))).toBeLessThan(2);
  });

  it('tenants are interleaved round-robin, oldest head first', async () => {
    const orgs = [0, 1, 2].map(() => new mongoose.Types.ObjectId());
    const start = Date.parse('2026-03-01T00:00:00Z');
    for (const [i, org] of orgs.entries()) await backlog(org, 10, start + i * 100);

    const page = await queueRepository.findDispatchableOutbox(6);
    expect(page.map((e) => String(e.orgId))).toEqual([...orgs, ...orgs].map(String));
  });

  it('still dispatches at most one event per aggregate and skips busy aggregates', async () => {
    const org = new mongoose.Types.ObjectId();
    const start = Date.parse('2026-03-01T00:00:00Z');
    const key = `inventory:${org}:p1:w1:low_stock`;
    await OutboxEvent.insertMany([
      {
        orgId: org,
        eventType: 'test.echo',
        eventKey: 'k1',
        aggregateKey: key,
        status: 'PENDING',
        payload: {},
        createdAt: new Date(start),
      },
      {
        orgId: org,
        eventType: 'test.echo',
        eventKey: 'k2',
        aggregateKey: key,
        status: 'PENDING',
        payload: {},
        createdAt: new Date(start + 1),
      },
      {
        orgId: org,
        eventType: 'test.echo',
        eventKey: 'busy-1',
        aggregateKey: `${key}-busy`,
        status: 'DISPATCHED',
        payload: {},
        createdAt: new Date(start),
      },
      {
        orgId: org,
        eventType: 'test.echo',
        eventKey: 'busy-2',
        aggregateKey: `${key}-busy`,
        status: 'PENDING',
        payload: {},
        createdAt: new Date(start + 2),
      },
    ]);
    const page = await queueRepository.findDispatchableOutbox(PAGE);
    expect(page.map((e) => e.eventKey)).toEqual(['k1']);
  });

  it('each poll query uses an index and examines a bounded number of documents', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const start = Date.parse('2026-03-01T00:00:00Z');
    await backlog(a, 500, start);
    await backlog(b, 1, start + 600_000);

    const heads = await dispatchableQueries.tenantHeads(PAGE).explain('executionStats');
    const headStages = stages(heads).map((s) => s.stage);
    expect(headStages).not.toContain('COLLSCAN');
    expect(headStages.some((s) => s === 'IXSCAN' || s === 'DISTINCT_SCAN')).toBe(true);

    const perTenant = /** @type {any} */ (
      await dispatchableQueries.tenantEvents(a, [], PAGE).explain('executionStats')
    );
    const tenantStages = stages(perTenant.queryPlanner?.winningPlan ?? perTenant).map(
      (s) => s.stage
    );
    expect(tenantStages).toContain('IXSCAN');
    expect(tenantStages).not.toContain('COLLSCAN');
    // Bounded by the page, not by A's 500-event backlog.
    expect(perTenant.executionStats.totalDocsExamined).toBeLessThanOrEqual(PAGE);
    expect(perTenant.executionStats.totalKeysExamined).toBeLessThanOrEqual(PAGE + 1);
  });
});
