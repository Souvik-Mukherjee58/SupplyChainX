// Purpose: One-off, explicit backfill for F14: carries the old org-wide "read" flag on notifications over to per-user read state, so no user's view changes when reads become per user; dry run by default.
// @ts-check
/**
 * Usage (from backend/, against the database in MONGO_URI):
 *   node scripts/migrations/backfillNotificationReads.js           # dry run: report only
 *   node scripts/migrations/backfillNotificationReads.js --apply   # write
 *
 * What it changes: before F14 a notification marked read was read for everyone in the org. For
 * each such row written before F14 (`isRead: true`, no `readStateMigrated` field), it adds a read
 * entry to `reads` for every user of that org whose role is in the row's `recipientRoles` (only
 * they can see it now), dated at the old `readAt`, and sets `readStateMigrated: true`. Unread
 * rows and rows written since F14 are not touched. Users already in `reads` are not added twice.
 *
 * Safety: each write is conditional on the row's `reads` being exactly as read (and still
 * unmigrated), so a user marking it read in between wins and the row is reported as skipped (run
 * again to pick it up). Running it twice changes nothing the second time. Back up first
 * (docs/runbooks/backup-restore.md).
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { loadConfig, loadEnvFileIfPresent } from '../../src/config/env.js';

const notifications = () => mongoose.connection.collection('notifications');
const users = () => mongoose.connection.collection('users');
const LEGACY_READ = { isRead: true, readStateMigrated: { $exists: false } };

/**
 * @typedef {{
 *   _id: import('mongoose').Types.ObjectId,
 *   orgId: import('mongoose').Types.ObjectId,
 *   recipientRoles?: string[],
 *   readAt?: Date | null,
 *   updatedAt?: Date,
 *   reads?: Array<{ userId: import('mongoose').Types.ObjectId, readAt: Date }>
 * }} LegacyNotification
 */

/**
 * Carry one row's org-wide read over to its recipients, if the row has not changed since read.
 * @param {LegacyNotification} doc
 * @returns {Promise<boolean>} whether it was written
 */
export async function backfillNotificationReads(doc) {
  const reads = doc.reads ?? [];
  const already = new Set(reads.map((r) => String(r.userId)));
  const recipients = await users()
    .find({ orgId: doc.orgId, role: { $in: doc.recipientRoles ?? [] } }, { projection: { _id: 1 } })
    .toArray();
  const readAt = doc.readAt ?? doc.updatedAt ?? new Date();
  const added = recipients
    .filter((u) => !already.has(String(u._id)))
    .map((u) => ({ userId: u._id, readAt }));
  const res = await notifications().updateOne(
    // Guard: unchanged since read. `reads` absent and `reads: []` both mean "no reads yet".
    {
      _id: doc._id,
      ...LEGACY_READ,
      ...(reads.length === 0
        ? { $or: [{ reads: { $exists: false } }, { reads: { $size: 0 } }] }
        : { reads: { $size: reads.length } }),
    },
    { $push: { reads: { $each: added } }, $set: { readStateMigrated: true } }
  );
  return res.modifiedCount === 1;
}

/**
 * @param {{ apply: boolean, log?: (line: string) => void }} options
 * @returns {Promise<{ apply: boolean, candidates: number, updated: number, skippedStale: number }>}
 */
export async function migrateNotificationReads({ apply, log = () => {} }) {
  const candidates = await notifications()
    .find(LEGACY_READ, {
      projection: { _id: 1, orgId: 1, recipientRoles: 1, readAt: 1, updatedAt: 1, reads: 1 },
    })
    .toArray();
  let updated = 0;
  let skippedStale = 0;
  for (const doc of candidates) {
    if (!apply) {
      log(`would update notification ${String(doc._id)} (org ${String(doc['orgId'])})`);
      continue;
    }
    const written = await backfillNotificationReads(/** @type {any} */ (doc));
    if (written) updated += 1;
    else skippedStale += 1;
    log(`${written ? 'updated' : 'skipped (changed meanwhile)'} notification ${String(doc._id)}`);
  }
  return { apply, candidates: candidates.length, updated, skippedStale };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  const apply = process.argv.includes('--apply');
  await connectDb(config.MONGO_URI);
  try {
    const out = (/** @type {string} */ line) => process.stdout.write(`${line}\n`);
    const report = await migrateNotificationReads({ apply, log: out });
    out(JSON.stringify(report));
    if (!apply) out('Dry run: nothing was written. Re-run with --apply to write.');
  } finally {
    await disconnectDb();
  }
}
