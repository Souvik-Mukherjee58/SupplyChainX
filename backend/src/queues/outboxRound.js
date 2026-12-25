// Purpose: One relay round (P5, G4, audit-1 F3): tenants with pending events served round-robin, the oldest event of each free aggregate, and tenants whose pending events all wait behind a blocked aggregate left out so they do not take the round's slots.
// @ts-check

/**
 * The oldest event of each aggregate (unkeyed events stand alone), in the order given.
 * @template {{ _id: unknown, aggregateKey?: string | null }} E
 * @param {E[]} events sorted oldest first
 * @returns {E[]}
 */
function oldestPerAggregate(events) {
  const seen = new Set();
  return events.filter((e) => {
    const key = e.aggregateKey ?? `id:${String(e._id)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Round-robin: the first event of each tenant, then the second, and so on, up to `limit`.
 * @template E
 * @param {E[][]} lists
 * @param {number} limit
 * @returns {E[]}
 */
function interleave(lists, limit) {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  /** @type {E[]} */
  const out = [];
  for (let round = 0; round < longest; round += 1) {
    for (const list of lists) {
      const item = list[round];
      if (item !== undefined) out.push(item);
    }
  }
  return out.slice(0, limit);
}

/**
 * @typedef {{
 *   tenantHeads: (limit: number) => Promise<Array<{ _id: import('mongoose').Types.ObjectId }>>,
 *   busyAggregates: (orgIds: import('mongoose').Types.ObjectId[]) => Promise<Array<string | null>>,
 *   tenantEvents: (orgId: import('mongoose').Types.ObjectId, busy: Array<string | null>, limit: number) => Promise<Array<{ _id: unknown, aggregateKey?: string | null }>>
 * }} RoundQueries
 */

/**
 * The events the relay may dispatch now: the tenant heads (which skip tenants whose pending
 * events are all blocked, F3), then each tenant's oldest event per free aggregate, interleaved.
 * @param {RoundQueries} queries
 * @param {number} limit
 */
export async function buildDispatchRound(queries, limit) {
  const heads = await queries.tenantHeads(limit);
  if (heads.length === 0) return [];
  const orgIds = heads.map((head) => head._id);
  const busy = await queries.busyAggregates(orgIds);
  const perTenant = await Promise.all(
    heads.map((head) =>
      queries.tenantEvents(head._id, busy, limit).then((events) => oldestPerAggregate(events))
    )
  );
  return interleave(perTenant, limit);
}

/**
 * The $lookup stage that finds what blocks a pending aggregate (F3, G6): an in-flight event of
 * the same aggregate, or a dead letter that parks it (anomaly checks do not).
 * @param {string} collection the outbox collection's name
 */
export function blockerLookup(collection) {
  return {
    $lookup: {
      from: collection,
      let: { key: '$aggregateKey' },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [
                { $ne: ['$$key', null] },
                { $eq: ['$aggregateKey', '$$key'] },
                {
                  $or: [
                    { $eq: ['$status', 'DISPATCHED'] },
                    // G6: a dead letter blocks unless it was emitted as not parking.
                    {
                      $and: [
                        { $eq: ['$status', 'DEAD_LETTER'] },
                        { $ne: ['$parkOnDeadLetter', false] },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
        { $limit: 1 },
        { $project: { _id: 1 } },
      ],
      as: 'blockers',
    },
  };
}
