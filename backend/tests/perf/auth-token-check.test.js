// Purpose: G3. The cost the per-request token-version check adds to authentication, measured without coverage instrumentation: a cache hit (the normal case) must add well under a millisecond, and a cache miss is one indexed read of the user. Prints the measurements recorded in docs/evidence/sde3-code/G3-latency.txt.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { User } from '../../src/modules/auth/model.js';
import { assertTokenCurrent } from '../../src/middleware/authenticate.js';
import {
  clearTokenStateCache,
  tokenStateCacheStats,
} from '../../src/modules/auth/tokenVersionService.js';

const SECRET = 'perf-access-secret-0123456789abcdef';

/** @param {() => unknown} fn @param {number} n */
async function timeMs(fn, n) {
  const samples = [];
  for (let i = 0; i < n; i += 1) {
    const t0 = process.hrtime.bigint();
    await fn();
    samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  samples.sort((a, b) => a - b);
  const pct = (/** @type {number} */ p) =>
    samples[Math.min(samples.length - 1, Math.floor(p * samples.length))] ?? 0;
  return { n, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) };
}

describe('token version check latency (G3)', () => {
  it('adds well under a millisecond on a cache hit', async () => {
    const user = await User.create({
      orgId: new (await import('mongoose')).default.Types.ObjectId(),
      name: 'Perf',
      email: `perf-${crypto.randomUUID()}@test.dev`,
      passwordHash: 'x',
      role: 'owner',
    });
    const authUser = /** @type {any} */ ({
      userId: String(user._id),
      orgId: String(user.orgId),
      role: 'owner',
      email: user.email,
    });
    const token = jwt.sign(
      { sub: String(user._id), orgId: String(user.orgId), role: 'owner', tv: 0 },
      SECRET
    );

    const verifyOnly = await timeMs(() => jwt.verify(token, SECRET), 5000);
    clearTokenStateCache();
    const miss = await timeMs(async () => {
      clearTokenStateCache();
      await assertTokenCurrent('GET', authUser, 0);
    }, 300);
    await assertTokenCurrent('GET', authUser, 0);
    const hit = await timeMs(() => assertTokenCurrent('GET', authUser, 0), 5000);

    const report = {
      jwtVerifyOnly: verifyOnly,
      checkCacheHit: hit,
      checkCacheMiss: miss,
      cache: tokenStateCacheStats(),
    };
    process.stdout.write(`G3 latency (ms): ${JSON.stringify(report)}\n`);
    expect(hit.p95).toBeLessThan(0.1);
    expect(miss.p95).toBeLessThan(25);
  });
});
