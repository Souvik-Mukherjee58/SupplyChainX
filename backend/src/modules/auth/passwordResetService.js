// Purpose: Password reset (F16): a single-use, expiring token stored only as a hash and sent through a pluggable delivery port; the same answer whether or not the address exists; a reset ends every session. The raw token is never logged.
// @ts-check
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { observePasswordResetDeliveryFailure } from '../../observability/metrics.js';
import { auditService } from '../audit/service.js';
import { authRepository } from './repository.js';
import { invalidateTokenState } from './tokenVersionService.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('./passwordResetDelivery.js').PasswordResetDelivery} PasswordResetDelivery */

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

const hashToken = (/** @type {string} */ token) =>
  crypto.createHash('sha256').update(token).digest('hex');

const invalidToken = () =>
  new AppError(400, 'INVALID_RESET_TOKEN', 'Password reset link is invalid, used or expired');

/**
 * @typedef {{
 *   config: AppConfig,
 *   delivery: PasswordResetDelivery,
 *   logger: LoggerLike | null,
 *   userSocketEvents?: UserSocketEventsPort | null | undefined,
 *   bcryptRounds: number
 * }} ResetDeps
 */

/**
 * Where a user's live sockets are told their sessions were revoked (G2).
 * @typedef {{ emit: (event: { kind: 'sessions_revoked', orgId: string, userId: string }) => Promise<void> }} UserSocketEventsPort
 */

/**
 * The least time a reset request takes (F29): an unknown address answers no sooner than a known
 * one, whose token write normally fits well inside it.
 */
const RESET_REQUEST_FLOOR_MS = 300;

/**
 * Always resolves the same way and in about the same time, so neither the answer nor its timing
 * tells whether the address exists (F29).
 * @param {ResetDeps} deps
 * @param {{ email: string }} params
 */
async function requestReset(deps, { email }) {
  const floor = new Promise((resolve) => setTimeout(resolve, RESET_REQUEST_FLOOR_MS));
  await issueResetToken(deps, email);
  await floor;
}

/**
 * Write a token for an active account and start its delivery. The delivery is not awaited: a
 * slow mail provider would otherwise show in the response time (F29); a failure is logged.
 * @param {ResetDeps} deps
 * @param {string} email
 */
async function issueResetToken({ config, delivery, logger }, email) {
  const user = await authRepository.findUserByEmail(email);
  if (!user || !user.isActive) return;
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
  await withTransaction((session) =>
    authRepository.replaceResetToken(
      { orgId: user.orgId, userId: user._id, tokenHash: hashToken(token), expiresAt },
      session
    )
  );
  // A fragment, so the token never reaches a server or proxy access log.
  const resetUrl = `${config.CORS_ORIGIN}/reset-password#token=${encodeURIComponent(token)}`;
  // The answer is already 202 whatever happens here (A1): a failure is logged and counted only.
  const logFailure = (/** @type {unknown} */ err) => {
    observePasswordResetDeliveryFailure();
    const msg = err instanceof Error ? err.message : String(err);
    logger?.warn({ err: msg, userId: String(user._id) }, 'Password reset delivery failed');
  };
  try {
    void Promise.resolve(
      delivery.deliver({ userId: String(user._id), email: user.email, resetUrl, expiresAt })
    ).catch(logFailure);
  } catch (err) {
    logFailure(err);
  }
}

/**
 * Set the new password, use the token, and revoke every session, in one transaction.
 * @param {ResetDeps} deps
 * @param {{ token: string, password: string, requestId?: string | null }} params
 */
async function confirmReset(
  { bcryptRounds, userSocketEvents },
  { token, password, requestId = null }
) {
  const live = await authRepository.findLiveResetToken(hashToken(token));
  if (!live) throw invalidToken();
  const passwordHash = await bcrypt.hash(password, bcryptRounds);
  await withTransaction(async (session) => {
    const used = await authRepository.useResetToken({ id: live._id, orgId: live.orgId }, session);
    if (!used) throw invalidToken();
    const user = await authRepository.setUserPasswordHash(
      { orgId: live.orgId, userId: live.userId, passwordHash },
      session
    );
    if (!user || !user.isActive) throw invalidToken();
    await authRepository.revokeAllUserTokens({ userId: live.userId, orgId: live.orgId }, session);
    await authRepository.bumpTokenVersion({ userId: live.userId, orgId: live.orgId }, session);
    await auditService.recordFor(
      { orgId: live.orgId, actorUserId: live.userId, actorRole: user.role, requestId },
      {
        action: 'user.password_reset',
        resource: 'users',
        resourceId: String(live.userId),
        details: {},
      },
      session
    );
  });
  // After commit: access tokens stop working (G3) and open sockets are disconnected (G2).
  invalidateTokenState(live.userId);
  await userSocketEvents?.emit({
    kind: 'sessions_revoked',
    orgId: String(live.orgId),
    userId: String(live.userId),
  });
}

/** @param {ResetDeps} deps */
export function createPasswordResetService(deps) {
  return {
    /** @param {{ email: string }} params */
    request: (params) => requestReset(deps, params),
    /** @param {{ token: string, password: string, requestId?: string | null }} params */
    confirm: (params) => confirmReset(deps, params),
  };
}
