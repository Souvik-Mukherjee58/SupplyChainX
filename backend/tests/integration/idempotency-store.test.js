// Purpose: H2 store guarantees: records from before leases hold their key for a lease from creation; a request whose key was taken over after its lease ended cannot settle or release the key afterwards (fenced by the lease token), and the unique index from before keys were per user is dropped at startup, safely more than once.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { idempotencyStore } from '../../src/middleware/idempotencyStore.js';

const scope = () => ({
  orgId: new mongoose.Types.ObjectId(),
  userId: new mongoose.Types.ObjectId(),
  key: `k-${crypto.randomUUID()}`,
  method: 'POST',
  path: '/api/v1/inventory/movements',
});

describe('idempotency store (H2)', () => {
  it('a taken-over request cannot settle or release the key; the new holder can', async () => {
    const s = scope();
    const stale = await idempotencyStore.begin({ scope: s, requestHash: 'h', leaseMs: -1 });
    const existing = await idempotencyStore.find(s);
    expect(existing?.status).toBe('IN_PROGRESS');
    const holder = await idempotencyStore.takeOver({ existing: /** @type {any} */ (existing) });
    expect(holder).not.toBeNull();
    // A second takeover from the same snapshot loses the compare-and-swap.
    expect(await idempotencyStore.takeOver({ existing: /** @type {any} */ (existing) })).toBeNull();

    expect(await idempotencyStore.complete({ ...stale, statusCode: 500, body: { stale: 1 } })).toBe(
      false
    );
    expect(await idempotencyStore.release(stale)).toBe(false);
    expect(
      await idempotencyStore.complete({
        .../** @type {any} */ (holder),
        statusCode: 201,
        body: { ok: 1 },
      })
    ).toBe(true);
    expect(await idempotencyStore.find(s)).toMatchObject({
      status: 'COMPLETED',
      statusCode: 201,
      responseBody: { ok: 1 },
    });
  });

  it('a lease that has not ended cannot be taken over', async () => {
    const s = scope();
    await idempotencyStore.begin({ scope: s, requestHash: 'h', leaseMs: 60_000 });
    const existing = await idempotencyStore.find(s);
    expect(await idempotencyStore.takeOver({ existing: /** @type {any} */ (existing) })).toBeNull();
  });

  it('a record from before leases holds its key for a lease from when it was created', async () => {
    const s = scope();
    const records = mongoose.connection.collection('httpidempotencyrecords');
    const base = {
      ...s,
      requestHash: 'h',
      status: 'IN_PROGRESS',
      leaseToken: null,
      leaseExpiresAt: null,
    };
    await records.insertOne({ ...base, createdAt: new Date() });
    const fresh = await idempotencyStore.find(s);
    expect(await idempotencyStore.takeOver({ existing: /** @type {any} */ (fresh) })).toBeNull();

    const old = { ...s, key: `${s.key}-old` };
    await records.insertOne({ ...base, ...old, createdAt: new Date(Date.now() - 10 * 60_000) });
    const stale = await idempotencyStore.find(old);
    expect(idempotencyStore.leaseEnd(/** @type {any} */ (stale), 120_000).getTime()).toBeLessThan(
      Date.now()
    );
    expect(
      await idempotencyStore.takeOver({ existing: /** @type {any} */ (stale) })
    ).not.toBeNull();
  });

  it('drops the legacy org-wide unique index, and dropping it twice is harmless', async () => {
    const records = mongoose.connection.collection('httpidempotencyrecords');
    await idempotencyStore.ensureIndexes();
    await records.createIndex({ orgId: 1, key: 1, method: 1, path: 1 }, { unique: true });
    await idempotencyStore.dropLegacyIndex();
    await idempotencyStore.dropLegacyIndex();
    const names = (await records.indexes()).map((i) => i.name);
    expect(names).not.toContain('orgId_1_key_1_method_1_path_1');
    expect(names).toContain('orgId_1_userId_1_key_1_method_1_path_1');
  });
});
