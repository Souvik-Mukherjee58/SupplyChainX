// Purpose: Edge plumbing branches: Redis URL parsing, graceful-shutdown timeout and failure, access-token payload checks, and Mongoose error mapping.
import jwt from 'jsonwebtoken';
import { authRepository } from '../../src/modules/auth/repository.js';
import { clearTokenStateCache } from '../../src/modules/auth/tokenVersionService.js';
import { describe, expect, it, vi } from 'vitest';
import { parseRedisUrl } from '../../src/config/redis.js';
import { authenticate } from '../../src/middleware/authenticate.js';
import { createErrorHandler } from '../../src/middleware/errorHandler.js';
import { requirePermission } from '../../src/middleware/requirePermission.js';
import { getActorContext } from '../../src/utils/envelope.js';
import { createGracefulShutdown } from '../../src/utils/gracefulShutdown.js';
import { checkMlReady } from '../../src/utils/httpFetch.js';
import { scopedOrgFilter } from '../../src/utils/tenantScope.js';

describe('parseRedisUrl', () => {
  it('reads host, port, credentials, db and TLS', () => {
    expect(parseRedisUrl('rediss://us%40er:p%3Ass@cache.example:6380/3')).toEqual({
      host: 'cache.example',
      port: 6380,
      username: 'us@er',
      password: 'p:ss',
      db: 3,
      tls: {},
      maxRetriesPerRequest: null,
    });
  });

  it('defaults the port, db and TLS, and ignores a non-numeric db', () => {
    expect(parseRedisUrl('redis://cache')).toMatchObject({
      port: 6379,
      db: 0,
      tls: undefined,
      username: undefined,
      password: undefined,
    });
    expect(parseRedisUrl('redis://cache/abc').db).toBe(0);
  });
});

describe('graceful shutdown', () => {
  it('forces exit 1 when draining takes longer than the timeout', async () => {
    vi.useFakeTimers();
    try {
      const onExit = vi.fn();
      const error = vi.fn();
      const shutdown = createGracefulShutdown({
        logger: /** @type {any} */ ({ info: vi.fn(), error }),
        workerRuntime: { close: () => new Promise(() => {}) },
        timeoutMs: 500,
        onExit,
      });
      void shutdown('SIGTERM');
      await vi.advanceTimersByTimeAsync(600);
      expect(error).toHaveBeenCalledWith(
        { timeoutMs: 500 },
        'Graceful shutdown timed out; forcing exit'
      );
      expect(onExit).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exits 1 and logs when a resource fails to close, and runs only once', async () => {
    const onExit = vi.fn();
    const error = vi.fn();
    const close = vi.fn(async () => {
      throw new Error('queue stuck');
    });
    const shutdown = createGracefulShutdown({
      logger: /** @type {any} */ ({ info: vi.fn(), error }),
      workerRuntime: { close },
      onExit,
    });
    await shutdown();
    await shutdown('SIGINT');
    expect(close).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith({ err: 'queue stuck' }, 'Error during graceful shutdown');
    expect(onExit).toHaveBeenCalledWith(1);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('quits ready Redis clients, disconnects connecting ones, and skips ended ones', async () => {
    const ready = { status: 'ready', quit: vi.fn(async () => 'OK'), disconnect: vi.fn() };
    const connecting = { status: 'reconnecting', quit: vi.fn(), disconnect: vi.fn() };
    const ended = { status: 'end', quit: vi.fn(), disconnect: vi.fn() };
    const onExit = vi.fn();
    await createGracefulShutdown({
      redisClients: /** @type {any} */ ([ready, connecting, ended, null]),
      onExit,
    })();
    expect(ready.quit).toHaveBeenCalledTimes(1);
    expect(connecting.quit).not.toHaveBeenCalled();
    expect(connecting.disconnect).toHaveBeenCalledTimes(1);
    expect(ended.quit).not.toHaveBeenCalled();
    expect(ended.disconnect).not.toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledWith(0);
  });
});

describe('authenticate', () => {
  const SECRET = 'unit-test-access-secret-0123456789';
  const run = (/** @type {string | undefined} */ header) => {
    const next = vi.fn();
    const req = /** @type {any} */ ({ headers: { authorization: header }, app: { locals: {} } });
    authenticate(/** @type {any} */ ({ JWT_ACCESS_SECRET: SECRET }))(
      req,
      /** @type {any} */ ({}),
      next
    );
    return { err: next.mock.calls[0]?.[0], req };
  };

  it.each([
    ['no header', undefined, 'Missing or invalid authorization header'],
    ['an empty bearer token', 'Bearer    ', 'Missing access token'],
    ['a string payload', `Bearer ${jwt.sign('plain', SECRET)}`, 'Invalid access token payload'],
    [
      'an unknown role',
      `Bearer ${jwt.sign({ sub: 'u', orgId: 'o', role: 'god' }, SECRET)}`,
      'Invalid access token role',
    ],
    [
      'a forged signature',
      `Bearer ${jwt.sign({ role: 'owner' }, 'another-secret-0123456789')}`,
      'Invalid or expired access token',
    ],
  ])('rejects %s with 401', (_name, header, message) => {
    const { err } = run(header);
    expect(err).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED', message });
  });

  it('accepts a valid token and hands off to the per-user rate limiter when present', async () => {
    // Since G3 the token's version is checked against the user's; this user is active at 0.
    vi.spyOn(authRepository, 'findTokenState').mockResolvedValue({
      tokenVersion: 0,
      isActive: true,
    });
    clearTokenStateCache();
    const token = jwt.sign({ sub: 'u1', orgId: 'o1', role: 'owner', email: 'a@b.dev' }, SECRET);
    const limiter = vi.fn();
    const req = /** @type {any} */ ({
      headers: { authorization: `Bearer ${token}` },
      app: { locals: { userRateLimiter: limiter } },
    });
    await authenticate(/** @type {any} */ ({ JWT_ACCESS_SECRET: SECRET }))(
      req,
      /** @type {any} */ ({}),
      vi.fn()
    );
    expect(req.user).toMatchObject({ userId: 'u1', orgId: 'o1', role: 'owner', email: 'a@b.dev' });
    expect(limiter).toHaveBeenCalledTimes(1);
  });
});

describe('Mongoose error mapping', () => {
  const handle = (/** @type {unknown} */ err) => {
    /** @type {any} */
    const out = {};
    const res = {
      locals: {},
      getHeader: () => undefined,
      setHeader: () => {},
      status(/** @type {number} */ s) {
        out.status = s;
        return this;
      },
      json(/** @type {any} */ b) {
        out.body = b;
        return this;
      },
    };
    createErrorHandler(null)(err, /** @type {any} */ ({}), /** @type {any} */ (res), () => {});
    return out;
  };

  it('maps validation, cast and duplicate-key errors to 400, 400 and 409', () => {
    const named = (/** @type {string} */ name, extra = {}) =>
      Object.assign(new Error(''), { name, ...extra });
    expect(handle(named('ValidationError'))).toMatchObject({
      status: 400,
      body: { error: { code: 'VALIDATION_ERROR', message: 'Validation failed' } },
    });
    expect(handle(named('CastError'))).toMatchObject({
      status: 400,
      body: { error: { code: 'INVALID_ID' } },
    });
    expect(handle(named('MongoServerError', { code: 11000 }))).toMatchObject({
      status: 409,
      body: { error: { code: 'CONFLICT' } },
    });
    expect(handle('a thrown string')).toMatchObject({
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR' } },
    });
  });
});

describe('guards that refuse missing context', () => {
  it('an empty org scope is a 400, never an unscoped query', () => {
    for (const orgId of [null, undefined, '', '   ']) {
      expect(() => scopedOrgFilter(orgId)).toThrow(
        expect.objectContaining({
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          message: 'Missing tenant orgId scope',
        })
      );
    }
    expect(scopedOrgFilter('o1', { a: 1 })).toEqual({ a: 1, orgId: 'o1' });
  });

  it('the permission guard and actor context need an authenticated user', () => {
    const next = vi.fn();
    requirePermission('products', 'read')(/** @type {any} */ ({}), /** @type {any} */ ({}), next);
    expect(next.mock.calls[0]?.[0]).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
    expect(() => getActorContext(/** @type {any} */ ({}))).toThrow(
      'Authentication context missing'
    );
  });

  it('the ML readiness check refuses to run without a URL', async () => {
    await expect(checkMlReady('', vi.fn())).rejects.toThrow('ML service configuration missing');
  });
});
