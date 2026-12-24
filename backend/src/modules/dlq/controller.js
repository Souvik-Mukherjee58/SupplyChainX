// Purpose: HTTP adapter for dlq: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import { listDlqQuerySchema } from './schema.js';
import { createDlqService } from './service.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/**
 * @param {AppConfig} config
 * @param {{ fetchImpl?: FetchFn | undefined, redisPublisher?: RedisClientLike | null }} [deps]
 */
export function createDlqController(
  config,
  { fetchImpl = globalThis.fetch, redisPublisher = null } = {}
) {
  const service = createDlqService(config, { fetchImpl, redisPublisher });
  return {
    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async list(req, res) {
      const query = getValidated(req, 'query', listDlqQuerySchema);
      const result = await service.list({ orgId: req.user?.orgId ?? '', ...query });
      return sendSuccess(res, result.items, result.meta);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async getById(req, res) {
      const doc = await service.getById({
        orgId: req.user?.orgId ?? '',
        id: String(req.params['id'] ?? ''),
      });
      return sendSuccess(res, doc);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async replay(req, res) {
      const result = await service.replay({
        orgId: req.user?.orgId ?? '',
        id: String(req.params['id'] ?? ''),
        actorUserId: req.user?.userId ?? '',
        actorRole: req.user?.role ?? 'analyst',
        requestId: getRequestId(req),
      });
      return sendSuccess(res, result);
    },
  };
}
