// Purpose: J5 / audit-1 F27. The hot and growing queries use an index that fits them: the requisition list sorts by createdAt without an in-memory sort, the open auto-reorder lookup run in every low-stock transaction reads only matching requisitions, and the audit log filtered by resource and action reads only matching rows.
import { REQUISITION_STATUSES } from '@supplychainx/shared/domain';
import mongoose from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog } from '../../../src/modules/audit/model.js';
import { Requisition } from '../../../src/modules/procurement/model.js';

/** @param {any} node @param {string[]} [out] */
/** The key patterns of the index scans in a plan. */
function keyPatterns(/** @type {any} */ node, /** @type {string[][]} */ out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.stage === 'IXSCAN') out.push(Object.keys(node.keyPattern));
  if (node.inputStage) keyPatterns(node.inputStage, out);
  for (const child of node.inputStages ?? []) keyPatterns(child, out);
  return out;
}

/** @param {any} node @param {string[]} [out] */
function stages(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.stage) out.push(node.stage);
  if (node.inputStage) stages(node.inputStage, out);
  for (const child of node.inputStages ?? []) stages(child, out);
  return out;
}

const orgId = new mongoose.Types.ObjectId();
const warehouses = Array.from({ length: 10 }, () => new mongoose.Types.ObjectId());
const products = Array.from({ length: 30 }, () => new mongoose.Types.ObjectId());

beforeAll(async () => {
  await Requisition.syncIndexes();
  await AuditLog.syncIndexes();
  await Requisition.insertMany(
    Array.from({ length: 300 }, (_, i) => ({
      orgId,
      reqNumber: `REQ-F27-${i}`,
      warehouseId: warehouses[i % 10],
      requesterId: new mongoose.Types.ObjectId(),
      source: i % 2 ? 'auto_reorder' : 'manual',
      status: REQUISITION_STATUSES[i % REQUISITION_STATUSES.length],
      items: [
        {
          productId: products[i % 30],
          sku: 'S',
          name: 'N',
          quantity: 1,
          unitCostPaise: 1,
          lineTotalPaise: 1,
        },
      ],
      totalAmountPaise: 1,
      createdAt: new Date(Date.now() - i * 60_000),
    }))
  );
  await AuditLog.insertMany(
    Array.from({ length: 300 }, (_, i) => ({
      orgId,
      actorUserId: new mongoose.Types.ObjectId(),
      actorRole: 'owner',
      resource: ['products', 'suppliers', 'warehouses', 'requisitions', 'users'][i % 5],
      action: `act.${i % 6}`,
      createdAt: new Date(Date.now() - i * 60_000),
    }))
  );
});

describe('indexes for growing queries (F27)', () => {
  it('the requisition list (with or without a status) is read in createdAt order from an index', async () => {
    for (const filter of [{ orgId }, { orgId, status: 'SUBMITTED' }]) {
      const plan = await Requisition.find(filter)
        .sort({ createdAt: -1 })
        .limit(10)
        .explain('executionStats');
      const used = stages(/** @type {any} */ (plan).queryPlanner.winningPlan);
      expect(used).not.toContain('SORT');
      expect(/** @type {any} */ (plan).executionStats.totalDocsExamined).toBeLessThanOrEqual(10);
    }
  });

  it('the open auto-reorder lookup reads only the requisitions that match', async () => {
    const plan = await Requisition.findOne({
      orgId,
      warehouseId: warehouses[1],
      source: 'auto_reorder',
      status: { $in: ['DRAFT', 'SUBMITTED'] },
      'items.productId': products[1],
    }).explain('executionStats');
    const stats = /** @type {any} */ (plan).executionStats;
    expect(stats.totalDocsExamined).toBeLessThanOrEqual(stats.nReturned + 2);
    // One compound index, org first, holding the lookup's equality fields.
    expect(keyPatterns(/** @type {any} */ (plan).queryPlanner.winningPlan)).toEqual([
      expect.arrayContaining(['orgId', 'warehouseId', 'items.productId']),
    ]);
  });

  it('the audit log filtered by resource and action reads only matching rows, without a sort', async () => {
    const plan = await AuditLog.find({ orgId, resource: 'products', action: 'act.0' })
      .sort({ createdAt: -1 })
      .limit(5)
      .explain('executionStats');
    const used = stages(/** @type {any} */ (plan).queryPlanner.winningPlan);
    expect(used).not.toContain('SORT');
    expect(/** @type {any} */ (plan).executionStats.totalDocsExamined).toBeLessThanOrEqual(5);
    expect(keyPatterns(/** @type {any} */ (plan).queryPlanner.winningPlan)).toEqual([
      ['orgId', 'resource', 'action', 'createdAt'],
    ]);
  });
});
