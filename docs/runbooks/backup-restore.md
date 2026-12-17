# Runbook: backup and restore

**Back up.** `scripts/ops/backup.sh [file]` writes a gzip `mongodump` archive of the `supplychainx` database (default `backups/supplychainx-<UTC>.archive.gz`; `backups/` is git-ignored). For a managed cluster, run `mongodump --uri "$MONGO_URI" --archive --gzip > file` from a trusted host. Keep copies off the database host.

**Restore.** Stop the API and worker, then run `scripts/ops/restore.sh <file>`. `--drop` replaces every collection in the archive, and indexes are restored from the archive's metadata. Then start the services and check `/ready`.

**Drill.** `scripts/ops/restore-drill.sh` runs against the Compose stack in the `backup-restore-drill` CI job, with output in the `restore-drill` artifact. It:

1. seeds synthetic data through the API;
2. fingerprints every collection (document count and a hash of all documents in `_id` order);
3. backs up, drops the database, checks the database really is empty, and restores;
4. requires identical fingerprints, a working login and the expected reads.

**What the drill does not prove.** Point-in-time recovery between backups needs oplog or managed-cluster backups; that is an owner decision ([OWNER-TASKS.md](../OWNER-TASKS.md)).
