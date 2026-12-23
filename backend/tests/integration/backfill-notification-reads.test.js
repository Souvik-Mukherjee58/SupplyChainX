// Purpose: F14 migration. A notification read under the old org-wide flag stays read for every user who can still see it (its recipient roles, same org), so nobody's view changes; unread and new rows are untouched; the dry run writes nothing; a row changed meanwhile is skipped, not overwritten; a second run does nothing.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
  backfillNotificationReads,
  migrateNotificationReads,
} from '../../scripts/migrations/backfillNotificationReads.js';

const notifications = () => mongoose.connection.collection('notifications');
const users = () => mongoose.connection.collection('users');
const oid = () => new mongoose.Types.ObjectId();
const READ_AT = new Date('2026-11-01T10:00:00Z');

async function seed() {
  const orgId = oid();
  const otherOrg = oid();
  const [owner, inventory, warehouse, outsider] = [oid(), oid(), oid(), oid()];
  await users().insertMany([
    { _id: owner, orgId, role: 'owner', email: `o-${owner}@t.dev` },
    { _id: inventory, orgId, role: 'inventory_manager', email: `i-${inventory}@t.dev` },
    { _id: warehouse, orgId, role: 'warehouse_manager', email: `w-${warehouse}@t.dev` },
    { _id: outsider, orgId: otherOrg, role: 'owner', email: `x-${outsider}@t.dev` },
  ]);
  const base = { orgId, type: 'system', title: 't', message: 'm', createdAt: READ_AT };
  const legacyRead = oid();
  const legacyUnread = oid();
  const current = oid();
  await notifications().insertMany([
    {
      _id: legacyRead,
      ...base,
      recipientRoles: ['owner', 'inventory_manager'],
      isRead: true,
      readAt: READ_AT,
      readByUserId: owner,
    },
    { _id: legacyUnread, ...base, recipientRoles: ['owner'], isRead: false, readAt: null },
    {
      _id: current,
      ...base,
      recipientRoles: ['owner'],
      isRead: true,
      readAt: READ_AT,
      readByUserId: owner,
      reads: [{ userId: owner, readAt: READ_AT }],
      readStateMigrated: true,
    },
  ]);
  return { owner, inventory, warehouse, outsider, legacyRead, legacyUnread, current };
}

const byId = (/** @type {mongoose.Types.ObjectId} */ id) => notifications().findOne({ _id: id });
const readers = (/** @type {any} */ doc) => (doc?.reads ?? []).map((r) => String(r.userId)).sort();

describe('backfill notification reads (F14)', () => {
  it('dry run reports and writes nothing', async () => {
    const s = await seed();
    const before = await notifications().find({}).sort({ _id: 1 }).toArray();
    const report = await migrateNotificationReads({ apply: false });
    expect(report).toEqual({ apply: false, candidates: 1, updated: 0, skippedStale: 0 });
    expect(await notifications().find({}).sort({ _id: 1 }).toArray()).toEqual(before);
    expect(s).toBeTruthy();
  });

  it('apply gives every user who can see a legacy-read notification their own read; others untouched', async () => {
    const s = await seed();
    const unreadBefore = await byId(s.legacyUnread);
    const currentBefore = await byId(s.current);

    const report = await migrateNotificationReads({ apply: true });
    expect(report).toEqual({ apply: true, candidates: 1, updated: 1, skippedStale: 0 });

    const migrated = await byId(s.legacyRead);
    // owner and inventory_manager can see it; warehouse_manager cannot; the other org never.
    expect(readers(migrated)).toEqual([String(s.owner), String(s.inventory)].sort());
    expect(migrated?.reads.every((/** @type {any} */ r) => +r.readAt === +READ_AT)).toBe(true);
    expect(migrated?.readStateMigrated).toBe(true);
    expect(await byId(s.legacyUnread)).toEqual(unreadBefore);
    expect(await byId(s.current)).toEqual(currentBefore);

    const again = await migrateNotificationReads({ apply: true });
    expect(again).toEqual({ apply: true, candidates: 0, updated: 0, skippedStale: 0 });
  });

  it('a notification changed after it was read is skipped, not overwritten, and picked up by a rerun', async () => {
    const s = await seed();
    const snapshot = await byId(s.legacyRead);
    // A user marks it read through the new code between the backfill's read and its write.
    await notifications().updateOne(
      { _id: s.legacyRead },
      { $push: { reads: { userId: s.inventory, readAt: new Date() } } }
    );
    expect(await backfillNotificationReads(/** @type {any} */ (snapshot))).toBe(false);
    expect(readers(await byId(s.legacyRead))).toEqual([String(s.inventory)]);

    const rerun = await migrateNotificationReads({ apply: true });
    expect(rerun.updated).toBe(1);
    expect(readers(await byId(s.legacyRead))).toEqual(
      [String(s.owner), String(s.inventory)].sort()
    );
  });
});
