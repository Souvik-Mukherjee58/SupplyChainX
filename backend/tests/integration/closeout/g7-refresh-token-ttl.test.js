// Purpose: overnight-5 L4/G7. Refresh tokens do not accumulate forever: MongoDB removes each one a day after it expires (a TTL index), when it can no longer be used or matter for reuse detection.
import { beforeAll, describe, expect, it } from 'vitest';
import { RefreshToken } from '../../../src/modules/auth/model.js';

beforeAll(async () => {
  await RefreshToken.syncIndexes();
});

describe('refresh token retention (G7)', () => {
  it('has a TTL index that removes a token a day after it expires', async () => {
    const ttl = (await RefreshToken.collection.indexes()).find(
      (i) => i.key['expiresAt'] === 1 && i.expireAfterSeconds !== undefined
    );
    expect(ttl?.expireAfterSeconds).toBe(86400);
  });
});
