// Purpose: Diagnostics for the outbox relay (G4): explain() of every query one dispatch round runs, so its cost can be measured and checked against the number of tenants.
// @ts-check
import { OutboxEvent } from './models.js';
import { dispatchableQueries } from './repository.js';

/**
 * The executionStats explain of each query of one dispatch round, in the order the relay runs
 * them (the per-tenant query once, for the first tenant).
 * @param {number} [limit]
 * @returns {Promise<Array<{ name: string, explain: unknown }>>}
 */
export async function explainDispatchRound(limit = 25) {
  const heads = await dispatchableQueries.tenantHeads(limit);
  const headsExplain = await dispatchableQueries.tenantHeads(limit).explain('executionStats');
  const db = OutboxEvent.db.db;
  if (!db) throw new Error('No database connection');
  const busyExplain = await db.command({
    explain: {
      distinct: OutboxEvent.collection.collectionName,
      key: 'aggregateKey',
      // The relay's own query, read back so the explain matches exactly what it runs.
      query: dispatchableQueries.busyAggregates(heads.map((head) => head._id)).getFilter(),
      hint: { status: 1, orgId: 1, createdAt: 1, _id: 1 },
    },
    verbosity: 'executionStats',
  });
  const first = heads[0];
  const perTenant = first
    ? [
        {
          name: 'tenantEvents (first tenant)',
          explain: await dispatchableQueries
            .tenantEvents(first._id, [], limit)
            .explain('executionStats'),
        },
      ]
    : [];
  return [
    { name: 'tenantHeads', explain: headsExplain },
    { name: 'busyAggregates (distinct, these tenants)', explain: busyExplain },
    ...perTenant,
  ];
}
