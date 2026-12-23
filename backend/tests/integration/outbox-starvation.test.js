// Purpose: A backlog parked behind one stuck aggregate must not stop other aggregates, or other tenants, from being dispatched.
import mongoose from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxEvent } from '../../src/queues/models.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';

const TENANT_A = new mongoose.Types.ObjectId();
const TENANT_B = new mongoose.Types.ObjectId();

function recordingQueue() {
  /** @type {string[]} */
  const added = [];
  return {
    added,
    async add(/** @type {string} */ _name, /** @type {{ eventKey: string }} */ data) {
      added.push(data.eventKey);
      return {};
    },
  };
}

let clock = Date.parse('2026-04-01T00:00:00Z');
/** @param {mongoose.Types.ObjectId} orgId @param {string} eventKey @param {string | null} aggregateKey @param {string} [status] */
async function event(orgId, eventKey, aggregateKey, status = 'PENDING') {
  clock += 1000;
  await OutboxEvent.create([
    {
      orgId,
      eventType: 'test.echo',
      eventKey,
      aggregateKey,
      status,
      payload: {},
      createdAt: new Date(clock),
    },
  ]);
}

const clean = () => OutboxEvent.deleteMany({ orgId: { $in: [TENANT_A, TENANT_B] } });
beforeEach(clean);
afterAll(clean);

describe('outbox relay under a parked backlog', () => {
  it('30 events parked behind a dead letter do not starve another tenant', async () => {
    await event(TENANT_A, 'stuck-0', 'agg-stuck', 'DEAD_LETTER');
    for (let i = 1; i <= 30; i += 1) await event(TENANT_A, `stuck-${i}`, 'agg-stuck');
    await event(TENANT_B, 'other-1', 'agg-other');

    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue });

    expect(queue.added).toEqual(['other-1']);
    expect(await OutboxEvent.countDocuments({ aggregateKey: 'agg-stuck', status: 'PENDING' })).toBe(
      30
    );
  });

  it('30 events behind an in-flight event do not starve other aggregates or unkeyed events', async () => {
    await event(TENANT_A, 'busy-0', 'agg-busy', 'DISPATCHED');
    for (let i = 1; i <= 30; i += 1) await event(TENANT_A, `busy-${i}`, 'agg-busy');
    await event(TENANT_A, 'free-1', 'agg-free');
    await event(TENANT_B, 'unkeyed-1', null);

    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['free-1', 'unkeyed-1']);
  });

  it('a long run of one free aggregate takes one slot, leaving room for every other aggregate', async () => {
    for (let i = 1; i <= 30; i += 1) await event(TENANT_A, `long-${i}`, 'agg-long');
    for (let i = 1; i <= 3; i += 1) await event(TENANT_B, `short-${i}`, `agg-short-${i}`);

    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue, limit: 4 });
    expect(queue.added).toEqual(['long-1', 'short-1', 'short-2', 'short-3']);
  });

  it('once the stuck event is resolved, its aggregate resumes in order', async () => {
    await event(TENANT_A, 'r-0', 'agg-r', 'DEAD_LETTER');
    await event(TENANT_A, 'r-1', 'agg-r');
    await event(TENANT_A, 'r-2', 'agg-r');
    await OutboxEvent.updateOne({ eventKey: 'r-0' }, { $set: { status: 'COMPLETED' } });

    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['r-1']);
  });
});
