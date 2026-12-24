// Purpose: Read-only detection for the B7 follow-up: lists records whose cost or stock setting is 0 and may have been saved from a blank form field before ADR-036 (a blank was sent as 0). It never writes; an owner decides what to correct.
// @ts-check
/**
 * Usage (from backend/, against the database in MONGO_URI):
 *   node scripts/audit/findZeroValueRecords.js            # report, at most 20 ids per check
 *   node scripts/audit/findZeroValueRecords.js --all      # every id
 *
 * A 0 may be a real value (a free sample, a product deliberately not reordered), so each record
 * is a candidate for review, not an error. What to do with it: docs/runbooks/zero-value-records.md.
 *
 * Read-only by construction: only find and countDocuments, on a connection opened with
 * readPreference secondaryPreferred where a replica set allows it.
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { loadConfig, loadEnvFileIfPresent } from '../../src/config/env.js';

/**
 * Each check: the collection, the filter, the fields to show, and what a blank field would have
 * caused there.
 */
export const ZERO_VALUE_CHECKS = Object.freeze([
  {
    name: 'stock_movements_zero_cost',
    collection: 'stockmovements',
    filter: { type: { $in: ['receipt', 'adjustment'] }, unitCostPaise: 0 },
    show: { orgId: 1, type: 1, productId: 1, warehouseId: 1, quantityDelta: 1, createdAt: 1 },
    effect: 'Stock valued at 0; the weighted-average cost was pulled down.',
  },
  {
    name: 'requisition_lines_zero_cost',
    collection: 'requisitions',
    filter: { 'items.unitCostPaise': 0 },
    show: { orgId: 1, reqNumber: 1, status: 1, createdAt: 1 },
    effect: 'A line priced at 0 instead of the product cost.',
  },
  {
    name: 'purchase_order_lines_zero_cost',
    collection: 'purchaseorders',
    filter: { 'items.unitCostPaise': 0 },
    show: { orgId: 1, poNumber: 1, status: 1, createdAt: 1 },
    effect: 'A purchase order line priced at 0, usually copied from a requisition line.',
  },
  {
    name: 'products_zero_cost',
    collection: 'products',
    filter: { unitCostPaise: 0 },
    show: { orgId: 1, sku: 1, name: 1, createdAt: 1 },
    effect: 'Receipts without a cost fall back to 0.',
  },
  {
    name: 'products_zero_reorder_point',
    collection: 'products',
    filter: { reorderPoint: 0 },
    show: { orgId: 1, sku: 1, name: 1, safetyStock: 1, createdAt: 1 },
    effect: 'Low-stock reordering is effectively off for the product.',
  },
  {
    name: 'warehouses_zero_capacity',
    collection: 'warehouses',
    filter: { capacityUnits: 0 },
    show: { orgId: 1, code: 1, name: 1, createdAt: 1 },
    effect: 'Capacity shown as 0 (no stock check reads it today).',
  },
]);

/**
 * @param {{ db?: NonNullable<typeof mongoose.connection.db>, sampleLimit?: number | null }} [options]
 * @returns {Promise<Array<{ name: string, collection: string, effect: string, count: number, byOrg: Record<string, number>, sample: unknown[] }>>}
 */
export async function findZeroValueRecords({ db, sampleLimit = 20 } = {}) {
  const database = db ?? mongoose.connection.db;
  if (!database) throw new Error('No database connection');
  const report = [];
  for (const check of ZERO_VALUE_CHECKS) {
    const coll = database.collection(check.collection);
    const count = await coll.countDocuments(check.filter);
    const cursor = coll.find(check.filter, { projection: check.show }).sort({ createdAt: 1 });
    const rows = await (sampleLimit === null ? cursor : cursor.limit(sampleLimit)).toArray();
    const orgRows = await coll.find(check.filter, { projection: { orgId: 1 } }).toArray();
    /** @type {Record<string, number>} */
    const byOrg = {};
    for (const row of orgRows) byOrg[String(row['orgId'])] = (byOrg[String(row['orgId'])] ?? 0) + 1;
    report.push({
      name: check.name,
      collection: check.collection,
      effect: check.effect,
      count,
      byOrg,
      sample: rows,
    });
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  await mongoose.connect(config.MONGO_URI, { readPreference: 'secondaryPreferred' });
  try {
    const report = await findZeroValueRecords({
      sampleLimit: process.argv.includes('--all') ? null : 20,
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write('Read-only: nothing was written.\n');
  } finally {
    await mongoose.disconnect();
  }
}
