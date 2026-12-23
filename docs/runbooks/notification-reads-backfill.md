# Runbook: backfill per-user notification reads

**Why.** Since F14, each user sees only notifications addressed to their role, and read state is per user. Before, marking a notification read marked it read for everyone in the org. Rows written before F14 have only that org-wide flag. Without the backfill, users would see those old notifications as unread again.

**What the backfill does.** `backend/scripts/migrations/backfillNotificationReads.js` takes each pre-F14 notification marked read (`isRead: true`, no `readStateMigrated` field). It adds a read entry, dated at the old `readAt`, for every user of that org whose role is in the notification's `recipientRoles`, then sets `readStateMigrated: true`. Unread rows and rows written since F14 are not touched, and users already in `reads` are not added twice. Each write is conditional on the row's `reads` being as read, so a user marking it read at the same moment wins, and that row is reported as skipped. A second run changes nothing. Tests: `backend/tests/integration/backfill-notification-reads.test.js`.

**Run it** (after deploying F14, so new reads are recorded per user)

1. Back up the database ([backup-restore.md](backup-restore.md)).
2. Dry run, from `backend/` with `MONGO_URI` pointing at the database: `node scripts/migrations/backfillNotificationReads.js`. It lists each notification it would change and writes nothing.
3. Apply: `node scripts/migrations/backfillNotificationReads.js --apply`. The last line is a JSON report: `candidates`, `updated`, `skippedStale`.
4. If `skippedStale` is above 0, run `--apply` again.

**Between deploy and backfill.** Old read notifications show as unread to everyone. Nothing is lost; the backfill restores each user's view.
