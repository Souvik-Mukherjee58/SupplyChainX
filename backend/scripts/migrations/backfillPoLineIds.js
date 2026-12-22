// Purpose: One-off, explicit backfill that gives each purchase-order line stored before line ids existed its own _id, so repeated products on a legacy PO can be received by line; dry run by default.
// @ts-check
/**
 * Usage (from backend/, against the database in MONGO_URI):
 *   node scripts/migrations/backfillPoLineIds.js           # dry run: report only, change nothing
 *   node scripts/migrations/backfillPoLineIds.js --apply   # write the ids
 *
 * What it changes: for each PO with lines lacking `_id`, it sets `items.<i>._id` to a new
 * ObjectId on exactly those lines and bumps `version`. Line order, quantities, prices and every
 * other field stay as they are; lines that already have an id keep it.
 *
 * Safety: each write is conditional on the PO's `version` being the one just read, so a receipt
 * or close that lands in between wins and that PO is reported as skipped (run again to pick it
 * up). Bumping `version` makes a receive dialog opened on the old data get a 409 and reload,
 * instead of writing a stale line list. Running it twice changes nothing the second time.
 * Back up first (docs/runbooks/backup-restore.md).
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { loadConfig, loadEnvFileIfPresent } from '../../src/config/env.js';

const collection = () => mongoose.connection.collection('purchaseorders');
const MISSING_LINE_ID = { items: { $elemMatch: { _id: { $exists: false } } } };

/**
 * Give one PO's id-less lines their own ids, if the PO has not changed since `po` was read.
 * @param {{ _id: import('mongoose').Types.ObjectId, version: number, items: Array<{ _id?: unknown }> }} po
 * @returns {Promise<boolean>} whether it was written
 */
export async function backfillPurchaseOrderLineIds(po) {
  /** @type {Record<string, import('mongoose').Types.ObjectId>} */
  const set = {};
  po.items.forEach((line, index) => {
    if (line._id === undefined) set[`items.${index}._id`] = new mongoose.Types.ObjectId();
  });
  if (Object.keys(set).length === 0) return false;
  const res = await collection().updateOne(
    { _id: po._id, version: po.version, ...MISSING_LINE_ID },
    { $set: set, $inc: { version: 1 } }
  );
  return res.modifiedCount === 1;
}

/**
 * @param {{ apply: boolean, log?: (line: string) => void }} options
 * @returns {Promise<{ apply: boolean, candidates: number, updated: number, skippedStale: number, withRepeatedProducts: number }>}
 */
export async function runPoLineIdBackfill({ apply, log = () => {} }) {
  const candidates = await collection()
    .find(MISSING_LINE_ID, { projection: { _id: 1, version: 1, items: 1, poNumber: 1 } })
    .toArray();
  let updated = 0;
  let skippedStale = 0;
  let withRepeatedProducts = 0;
  for (const po of candidates) {
    const products = po['items'].map((/** @type {any} */ l) => String(l.productId));
    const repeated = new Set(products).size < products.length;
    if (repeated) withRepeatedProducts += 1;
    if (!apply) {
      log(
        `would update ${po['poNumber']} (${po['items'].length} lines${repeated ? ', repeated products' : ''})`
      );
      continue;
    }
    const written = await backfillPurchaseOrderLineIds(/** @type {any} */ (po));
    if (written) updated += 1;
    else skippedStale += 1;
    log(`${written ? 'updated' : 'skipped (changed meanwhile)'} ${po['poNumber']}`);
  }
  return { apply, candidates: candidates.length, updated, skippedStale, withRepeatedProducts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  const apply = process.argv.includes('--apply');
  await connectDb(config.MONGO_URI);
  try {
    const out = (/** @type {string} */ line) =>
      process.stdout.write(`${line}
`);
    const report = await runPoLineIdBackfill({ apply, log: out });
    out(JSON.stringify(report));
    if (!apply) out('Dry run: nothing was written. Re-run with --apply to write.');
  } finally {
    await disconnectDb();
  }
}
