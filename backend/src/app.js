// Purpose: Builds the Express app from injected dependencies so tests, the API server and e2e harness share one wiring.
// @ts-check
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { createLogger } from './config/logger.js';
import { checkDbReady } from './config/db.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createRequestLogger } from './middleware/requestLogger.js';
import { createRedisRateLimiter } from './middleware/redisRateLimit.js';
import { createErrorHandler } from './middleware/errorHandler.js';
import {
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  sendSuccess,
} from './utils/envelope.js';
import { queueRepository } from './queues/repository.js';
import {
  httpMetricsMiddleware,
  isInternalMetricsRequest,
  metricsRegistry,
  refreshInfraMetrics,
} from './observability/metrics.js';
import { createAuthRouter } from './modules/auth/routes.js';
import { createLoggingInviteDelivery } from './modules/rbac/inviteDelivery.js';
import { createUserSocketEvents } from './realtime/userSockets.js';
import { createRbacRouter } from './modules/rbac/routes.js';
import { createAuditRouter } from './modules/audit/routes.js';
import { createWarehousesRouter } from './modules/warehouses/routes.js';
import { createSuppliersRouter } from './modules/suppliers/routes.js';
import { createProductsRouter } from './modules/products/routes.js';
import { createInventoryRouter } from './modules/inventory/routes.js';
import { createProcurementRouter } from './modules/procurement/routes.js';
import { createDashboardRouter } from './modules/dashboard/routes.js';
import { createForecastRouter } from './modules/forecast/routes.js';
import { createNotificationsRouter } from './modules/notifications/routes.js';
import { createShipmentsRouter } from './modules/shipments/routes.js';
import { createAnomaliesRouter } from './modules/anomalies/routes.js';
import { createAnalyticsRouter } from './modules/analytics/routes.js';
import { createDlqRouter } from './modules/dlq/routes.js';

/** @typedef {import('./types/common.js').AppConfig} AppConfig */
/** @typedef {import('./types/common.js').FetchFn} FetchFn */
/** @typedef {import('./types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('./types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('./types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('./types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('./types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * @typedef {object} CreateAppOptions
 * @property {AppConfig} config
 * @property {() => Promise<Record<string, unknown>>} [checkReady]
 * @property {LoggerLike} [logger]
 * @property {RedisClientLike | null} [redisClient]
 * @property {FetchFn} [fetchImpl]
 * @property {((events: unknown[]) => Promise<unknown>) | null} [onOutboxEvents]
 * @property {number} [authRateLimitMax]
 * @property {number} [registerRateLimitMax] sign-ups per IP per hour (default: AUTH_REGISTER_RATE_LIMIT_MAX, else authRateLimitMax)
 * @property {number} [apiRateLimitPerIp]
 * @property {number} [apiRateLimitPerUser]
 * @property {number} [apiRateLimitWindowSeconds]
 * @property {import('./modules/auth/passwordResetDelivery.js').PasswordResetDelivery} [passwordResetDelivery] how password reset links reach users (default: none is sent; an owner wires a mailer)
 * @property {import('./modules/rbac/inviteDelivery.js').InviteDelivery} [inviteDelivery] how invitation links reach invitees (default: log that one was created; the inviter copies the link)
 */

/**
 * @param {AppConfig} config
 * @param {Partial<CreateAppOptions>} overrides
 */
function resolveRateLimits(config, overrides) {
  const authRateLimitMax = overrides.authRateLimitMax ?? config.AUTH_RATE_LIMIT_MAX ?? 10;
  return {
    authRateLimitMax,
    registerRateLimitMax:
      overrides.registerRateLimitMax ?? config.AUTH_REGISTER_RATE_LIMIT_MAX ?? authRateLimitMax,
    apiRateLimitPerIp: overrides.apiRateLimitPerIp ?? config.API_RATE_LIMIT_IP ?? 600,
    apiRateLimitPerUser: overrides.apiRateLimitPerUser ?? config.API_RATE_LIMIT_USER ?? 300,
    apiRateLimitWindowSeconds: overrides.apiRateLimitWindowSeconds ?? 60,
  };
}

/**
 * @param {import('express').Express} app
 * @param {{ config: AppConfig, logger: LoggerLike }} params
 */
function registerCoreMiddleware(app, { config, logger }) {
  app.set('trust proxy', 1);
  app.use(helmet());
  // Exact-match origin: any other origin gets no Access-Control-Allow-Origin at all.
  app.use(
    cors({
      origin: (origin, done) => done(null, origin === config.CORS_ORIGIN ? origin : false),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.use(httpMetricsMiddleware);
  app.use(createRequestLogger(logger));
}

/**
 * @param {import('express').Express} app
 * @param {{ config: AppConfig, checkReady: () => Promise<Record<string, unknown>>, logger: LoggerLike }} params
 */
function registerInfraRoutes(app, { config, checkReady, logger }) {
  app.get(
    '/metrics',
    async (
      /** @type {AuthenticatedRequest} */ req,
      /** @type {ExpressResponse} */ res,
      /** @type {ExpressNextFunction} */ next
    ) => {
      if (!isInternalMetricsRequest(req, config)) {
        return next(new ForbiddenError('Internal only'));
      }
      try {
        // A database or queue that cannot be read (for example during an election) leaves the
        // infra gauges at their last values; the scrape still answers (audit-1 F2).
        await refreshInfraMetrics({
          getInfraMetricsSnapshot: () => queueRepository.getInfraMetricsSnapshot(),
          workflowsQueue: app.locals.workflowsQueue || null,
        }).catch((err) => logger.warn({ err: String(err) }, 'Infra metrics refresh failed'));
        res.set('Content-Type', metricsRegistry.contentType);
        return res.end(await metricsRegistry.metrics());
      } catch (err) {
        return next(err);
      }
    }
  );
  // Liveness: the process answers. Never checks dependencies, so a database outage does not make
  // the platform restart healthy processes. /health is the original name, kept for existing probes.
  const live = (/** @type {unknown} */ _req, /** @type {ExpressResponse} */ res) =>
    sendSuccess(res, { status: 'ok' });
  app.get('/healthz', live);
  app.get('/health', live);
  app.get(
    '/ready',
    async (_req, /** @type {ExpressResponse} */ res, /** @type {ExpressNextFunction} */ next) => {
      try {
        // Readiness: checkReady throws when a required dependency is down (503 below). A
        // dependency reported as 'down' without throwing (the ML service) makes it 'degraded'.
        const checks = await checkReady();
        const status = Object.values(checks).includes('down') ? 'degraded' : 'ready';
        return sendSuccess(res, { status, checks });
      } catch {
        return next(new ServiceUnavailableError('Service dependencies are not ready'));
      }
    }
  );
}

/**
 * @param {import('express').Express} app
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn | undefined,
 *   authRateLimitMax: number,
 *   registerRateLimitMax: number,
 *   rbacDeps: Parameters<typeof createRbacRouter>[1],
 *   authDeps: Omit<NonNullable<Parameters<typeof createAuthRouter>[1]>, 'authRateLimitMax' | 'registerRateLimitMax' | 'redisClient'>,
 *   redisClient: RedisClientLike | null
 * }} params
 */
function registerApiRoutes(
  app,
  { config, fetchImpl, authRateLimitMax, registerRateLimitMax, rbacDeps, authDeps, redisClient }
) {
  app.use(
    '/api/v1/auth',
    createAuthRouter(config, { authRateLimitMax, registerRateLimitMax, redisClient, ...authDeps })
  );
  app.use('/api/v1/rbac', createRbacRouter(config, rbacDeps));
  app.use('/api/v1/audit', createAuditRouter(config));
  app.use('/api/v1/warehouses', createWarehousesRouter(config));
  app.use('/api/v1/suppliers', createSuppliersRouter(config));
  app.use('/api/v1/products', createProductsRouter(config));
  app.use('/api/v1/inventory', createInventoryRouter(config));
  app.use('/api/v1/procurement', createProcurementRouter(config));
  app.use('/api/v1/dashboard', createDashboardRouter(config));
  app.use('/api/v1/forecast', createForecastRouter(config, { fetchImpl }));
  app.use('/api/v1/notifications', createNotificationsRouter(config));
  app.use('/api/v1/shipments', createShipmentsRouter(config, { fetchImpl }));
  app.use('/api/v1/anomalies', createAnomaliesRouter(config));
  app.use('/api/v1/analytics', createAnalyticsRouter(config));
  app.use('/api/v1/dlq', createDlqRouter(config, { fetchImpl, redisPublisher: redisClient }));
}

/**
 * @param {CreateAppOptions} options
 * @returns {import('express').Express}
 */
export function createApp(options) {
  const {
    config,
    checkReady = checkDbReady,
    logger: providedLogger,
    redisClient = null,
    fetchImpl,
    onOutboxEvents = null,
  } = options;
  const limits = resolveRateLimits(config, options);
  const logger = providedLogger || createLogger(config.LOG_LEVEL);
  const app = express();
  app.locals.onOutboxEvents = onOutboxEvents;
  app.locals.redisClient = redisClient;

  const rateLimiter = createRedisRateLimiter({
    redisClient,
    prefix: 'api_rl',
    windowSeconds: limits.apiRateLimitWindowSeconds,
    maxPerIp: limits.apiRateLimitPerIp,
    maxPerUser: limits.apiRateLimitPerUser,
  });
  app.locals.userRateLimiter = rateLimiter;

  registerCoreMiddleware(app, { config, logger });
  registerInfraRoutes(app, { config, checkReady, logger });
  app.use('/api/v1', rateLimiter);
  const inviteDelivery = options.inviteDelivery ?? createLoggingInviteDelivery(logger);
  // app.locals.io is attached after the app is built (server.js), so it is read when used.
  const userSocketEvents = createUserSocketEvents({
    getIo: () => app.locals.io ?? null,
    redisClient,
    logger,
  });
  registerApiRoutes(app, {
    config,
    fetchImpl,
    redisClient,
    authRateLimitMax: limits.authRateLimitMax,
    registerRateLimitMax: limits.registerRateLimitMax,
    rbacDeps: { inviteDelivery, logger, userSocketEvents },
    authDeps: { passwordResetDelivery: options.passwordResetDelivery, logger, userSocketEvents },
  });
  app.use((_req, _res, next) => next(new NotFoundError('Route not found')));
  app.use(createErrorHandler(logger));
  return app;
}
