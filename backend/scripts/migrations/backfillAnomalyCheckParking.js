// Purpose: One-off, explicit backfill for overnight-5 L4 (audit-3 L6): anomaly-check outbox events written before G6 have no parkOnDeadLetter flag, so one dead-lettered before G6 still parks its stock position's later checks. This marks every such event as not parking; dry run by default.
// @ts-check
/**
 * Usage (from backend/, against the database in MONGO_URI):
 *   node scripts/migrations/backfillAnomalyCheckParking.js           # dry run: report only
 *   node scripts/migrations/backfillAnomalyCheckParking.js --apply   # write
 *
 * What it changes: every outbox event with `eventType: 'inventory.anomaly_check'` and no
 * `parkOnDeadLetter` field gets `parkOnDeadLetter: false`, the value such events have been
 * written with since G6. Nothing else is touched: other event types keep parking behind their
 * dead letters, and events written since G6 already carry the flag.
 *
 * Safety: one conditional update (the field must still be missing), so running it twice changes
 * nothing the second time. Back up first (docs/runbooks/backup-restore.md).
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { loadConfig, loadEnvFileIfPresent } from '../../src/config/env.js';

const outbox = () => mongoose.connection.collection('outboxevents');
const UNFLAGGED = { eventType: 'inventory.anomaly_check', parkOnDeadLetter: { $exists: false } };

/**
 * @param {{ apply: boolean }} params
 * @returns {Promise<{ apply: boolean, candidates: number, updated: number }>}
 */
export async function migrateAnomalyCheckParking({ apply }) {
  const candidates = await outbox().countDocuments(UNFLAGGED);
  if (!apply) return { apply, candidates, updated: 0 };
  const res = await outbox().updateMany(UNFLAGGED, { $set: { parkOnDeadLetter: false } });
  return { apply, candidates, updated: res.modifiedCount };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  const apply = process.argv.includes('--apply');
  await connectDb(config.MONGO_URI);
  try {
    const out = (/** @type {string} */ line) => process.stdout.write(`${line}\n`);
    out(JSON.stringify(await migrateAnomalyCheckParking({ apply })));
    if (!apply) out('Dry run: nothing was written. Re-run with --apply to write.');
  } finally {
    await disconnectDb();
  }
}
