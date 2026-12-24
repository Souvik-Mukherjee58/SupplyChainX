// Purpose: J2. In-process keyed locks: holders of one key run one at a time in arrival order, different keys run in parallel, a waiter past its deadline gets a retryable 503 without breaking the queue, and keys are taken in sorted order so two multi-key callers cannot wait on each other in a cycle.
import { describe, expect, it } from 'vitest';
import { withKeyedLocks } from '../../src/utils/keyedLock.js';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

describe('withKeyedLocks (J2)', () => {
  it('serialises one key in arrival order and runs different keys in parallel', async () => {
    const order = [];
    let inside = 0;
    let maxInside = 0;
    const job = (/** @type {string} */ key, /** @type {number} */ id) =>
      withKeyedLocks([key], 2000, async () => {
        inside += 1;
        maxInside = Math.max(maxInside, inside);
        order.push(id);
        await sleep(20);
        inside -= 1;
      });
    await Promise.all([job('a', 1), job('a', 2), job('a', 3)]);
    expect(order).toEqual([1, 2, 3]);
    expect(maxInside).toBe(1);

    const started = Date.now();
    await Promise.all([
      withKeyedLocks(['x'], 2000, () => sleep(100)),
      withKeyedLocks(['y'], 2000, () => sleep(100)),
    ]);
    expect(Date.now() - started).toBeLessThan(180);
  });

  it('a waiter past its deadline gets a 503 and the queue keeps working', async () => {
    const holder = withKeyedLocks(['k'], 2000, () => sleep(200));
    const late = withKeyedLocks(['k'], 50, async () => 'never').catch((e) => e);
    const after = withKeyedLocks(['k'], 2000, async () => 'ran');
    const err = await late;
    expect(err).toMatchObject({ statusCode: 503, details: { reason: 'row_queue_timeout' } });
    await holder;
    await expect(after).resolves.toBe('ran');
  });

  it('reports the time spent waiting and takes multiple keys in sorted order', async () => {
    const holder = withKeyedLocks(['b'], 2000, () => sleep(80));
    const waited = await withKeyedLocks(['b', 'a'], 2000, async (ms) => ms);
    await holder;
    expect(waited).toBeGreaterThanOrEqual(60);
    // Opposite key orders do not deadlock.
    await Promise.all([
      withKeyedLocks(['p', 'q'], 2000, () => sleep(20)),
      withKeyedLocks(['q', 'p'], 2000, () => sleep(20)),
    ]);
  });
});
