// Purpose: HTTP adapter for password reset (F16): validated input in, the service called, the envelope out. The request answer is the same whether or not the address exists.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import { createLoggingPasswordResetDelivery } from './passwordResetDelivery.js';
import { createPasswordResetService } from './passwordResetService.js';
import { confirmPasswordResetSchema, requestPasswordResetSchema } from './schema.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../../types/common.js').LoggerLike} LoggerLike */

/**
 * @param {AppConfig} config
 * @param {{
 *   passwordResetDelivery?: import('./passwordResetDelivery.js').PasswordResetDelivery | undefined,
 *   logger?: LoggerLike | null | undefined,
 *   userSocketEvents?: import('./passwordResetService.js').UserSocketEventsPort | null | undefined
 * }} [deps]
 */
export function createPasswordResetController(
  config,
  { passwordResetDelivery, logger = null, userSocketEvents = null } = {}
) {
  const service = createPasswordResetService({
    config,
    delivery: passwordResetDelivery ?? createLoggingPasswordResetDelivery(logger),
    logger,
    userSocketEvents,
    bcryptRounds: config.NODE_ENV === 'test' ? 4 : 10,
  });
  return {
    /** @param {AuthenticatedRequest} req @param {ExpressResponse} res */
    async request(req, res) {
      const { email } = getValidated(req, 'body', requestPasswordResetSchema);
      await service.request({ email });
      return sendSuccess(res, { accepted: true }, {}, 202);
    },

    /** @param {AuthenticatedRequest} req @param {ExpressResponse} res */
    async confirm(req, res) {
      const { token, password } = getValidated(req, 'body', confirmPasswordResetSchema);
      await service.confirm({ token, password, requestId: getRequestId(req) });
      return sendSuccess(res, { reset: true });
    },
  };
}
