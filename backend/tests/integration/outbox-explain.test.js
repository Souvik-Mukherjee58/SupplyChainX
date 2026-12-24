// Purpose: G4 diagnostics. explainDispatchRound explains the queries one relay round runs, in order, each backed by an index and bounded by the page, so the round's cost can be checked against the number of tenants.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { OutboxEvent } from '../../src/queues/models.js';
import { explainDispatchRound } from '../../src/queues/outboxExplain.repository.js';

describe('explainDispatchRound (G4)', () => {
  it('explains tenant heads, the round tenants’ busy aggregates and one tenant’s events', async () => {
    const org = new mongoose.Types.ObjectId();
    await OutboxEvent.insertMany([
      {
        orgId: org,
        eventType: 'test.echo',
        eventKey: 'p1',
        aggregateKey: `a:${org}:1`,
        status: 'PENDING',
        payload: {},
      },
      {
        orgId: org,
        eventType: 'test.echo',
        eventKey: 'd1',
        aggregateKey: `a:${org}:2`,
        status: 'DISPATCHED',
        payload: {},
      },
    ]);
    const plans = await explainDispatchRound(25);
    expect(plans.map((p) => p.name)).toEqual([
      'tenantHeads',
      'busyAggregates (distinct, these tenants)',
      'tenantEvents (first tenant)',
    ]);
    const text = JSON.stringify(plans);
    expect(text).toContain('IXSCAN');
    expect(text).not.toContain('COLLSCAN');
  });

  it('with nothing pending, explains no per-tenant query', async () => {
    const plans = await explainDispatchRound(25);
    expect(plans.map((p) => p.name)).toEqual([
      'tenantHeads',
      'busyAggregates (distinct, these tenants)',
    ]);
  });
});
