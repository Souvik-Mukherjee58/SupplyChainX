// Purpose: Token issuing and refresh-rotation helpers shared by register, login, refresh and invite acceptance.
// @ts-check
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { observeRefreshGraceRetry } from '../../observability/metrics.js';
import { refreshRetryRepository } from './refreshRetry.repository.js';
import { authRepository } from './repository.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * @typedef {object} UserRecordLike
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {import('mongoose').Types.ObjectId} orgId
 * @property {string} name
 * @property {string} email
 * @property {UserRole} role
 * @property {boolean} isActive
 * @property {number} [tokenVersion]
 */

/** @param {string} rawToken */
export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/** @param {string} name */
export function generateSlug(name) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'org'}-${suffix}`;
}

/** @param {UserRecordLike} user */
export function sanitizeUser(user) {
  return {
    id: user._id.toString(),
    orgId: user.orgId.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
  };
}

/**
 * @param {UserRecordLike} user
 * @param {AppConfig} config
 */
function signAccessToken(user, config) {
  const expiresIn = /** @type {NonNullable<import('jsonwebtoken').SignOptions['expiresIn']>} */ (
    config.JWT_ACCESS_TTL
  );
  return jwt.sign(
    {
      sub: user._id.toString(),
      orgId: user.orgId.toString(),
      role: user.role,
      email: user.email,
      // G3: the user's token version; a later bump revokes this token on its next use.
      tv: user.tokenVersion ?? 0,
    },
    config.JWT_ACCESS_SECRET,
    { expiresIn }
  );
}

/**
 * @param {{
 *   user: UserRecordLike,
 *   config: AppConfig,
 *   refreshTtlMs: number,
 *   familyId?: string,
 *   session?: MongoSession | null
 * }} params
 */
export async function issueTokenPair({
  user,
  config,
  refreshTtlMs,
  familyId = crypto.randomUUID(),
  session = null,
}) {
  const rawRefreshToken = crypto.randomBytes(48).toString('hex');
  const tokenHash = hashToken(rawRefreshToken);
  const expiresAt = new Date(Date.now() + refreshTtlMs);

  await authRepository.createRefreshToken(
    { orgId: user.orgId, userId: user._id, familyId, tokenHash, expiresAt },
    session
  );

  const accessToken = signAccessToken(user, config);
  return { accessToken, rawRefreshToken, expiresAt };
}

/**
 * Reuse is treated as theft: the whole family is revoked (F6, ADR-037).
 * @param {string} familyId
 * @returns {Promise<never>}
 */
async function revokeFamilyForReuse(familyId) {
  await authRepository.revokeTokenFamily(familyId);
  throw new AppError(
    401,
    'TOKEN_REUSE_DETECTED',
    'Refresh token reuse detected; session family revoked'
  );
}

/**
 * A2 (ADR-055): a rotated token presented again within the window may be the retry of a reply
 * that was lost. Whether its successor is still unused is checked when the retry is written.
 * @param {{ revokedAt?: Date | null, replacedByTokenHash?: string | null, expiresAt: Date }} tokenDoc
 * @param {number} graceMs
 */
function isRetryCandidate(tokenDoc, graceMs) {
  const now = Date.now();
  return Boolean(
    graceMs > 0 &&
    tokenDoc.revokedAt &&
    tokenDoc.replacedByTokenHash &&
    now - tokenDoc.revokedAt.getTime() <= graceMs &&
    tokenDoc.expiresAt.getTime() > now
  );
}

/**
 * @param {{ rawRefreshToken?: string | undefined, graceMs?: number }} params
 */
export async function validateIncomingRefreshToken({ rawRefreshToken, graceMs = 0 }) {
  if (!rawRefreshToken) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing refresh token');
  }
  const tokenDoc = await authRepository.findRefreshTokenByHash(hashToken(rawRefreshToken));
  if (!tokenDoc) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid refresh token');
  }
  const isRetry = isRetryCandidate(tokenDoc, graceMs);
  if (tokenDoc.revokedAt && !isRetry) await revokeFamilyForReuse(tokenDoc.familyId);
  if (tokenDoc.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, 'UNAUTHORIZED', 'Refresh token expired');
  }
  const user = await authRepository.findUserByIdAndOrg(tokenDoc.userId, tokenDoc.orgId);
  if (!user || !user.isActive) {
    throw new AppError(401, 'UNAUTHORIZED', 'User account is inactive');
  }
  return { tokenDoc, user, isRetry };
}

/**
 * @param {{
 *   tokenDoc: { _id: import('mongoose').Types.ObjectId, familyId: string },
 *   user: UserRecordLike,
 *   config: AppConfig,
 *   refreshTtlMs: number
 * }} params
 */
export async function rotateRefreshTokenInTx({ tokenDoc, user, config, refreshTtlMs }) {
  const nextRawToken = crypto.randomBytes(48).toString('hex');
  const nextHash = hashToken(nextRawToken);
  const expiresAt = new Date(Date.now() + refreshTtlMs);

  const rotated = await withTransaction(async (session) => {
    const parent = await authRepository.markRefreshTokenRotated(
      { id: tokenDoc._id, replacedByTokenHash: nextHash, revokedAt: new Date() },
      session
    );
    // Another request rotated this token first: issue no child (the transaction writes nothing).
    if (!parent) return false;
    await authRepository.createRefreshToken(
      {
        orgId: user.orgId,
        userId: user._id,
        familyId: tokenDoc.familyId,
        tokenHash: nextHash,
        expiresAt,
      },
      session
    );
    return true;
  });
  // Same policy as presenting an already-revoked token: revoke the whole family.
  if (!rotated) await revokeFamilyForReuse(tokenDoc.familyId);

  return {
    accessToken: signAccessToken(user, config),
    refreshToken: nextRawToken,
    refreshExpiresAt: expiresAt,
  };
}

/**
 * A2 (ADR-055): retry of a lost rotation, in one transaction: revoke the presented token's
 * successor only if still unused, point the token at a new one in the same family. A concurrent
 * retry conflicts and re-runs against the new successor (one live token); a used one is theft.
 * @param {{
 *   tokenDoc: { _id: import('mongoose').Types.ObjectId, familyId: string },
 *   user: UserRecordLike,
 *   config: AppConfig,
 *   refreshTtlMs: number
 * }} params
 */
export async function retryLostRotationInTx({ tokenDoc, user, config, refreshTtlMs }) {
  const nextRawToken = crypto.randomBytes(48).toString('hex');
  const nextHash = hashToken(nextRawToken);
  const expiresAt = new Date(Date.now() + refreshTtlMs);
  const { familyId } = tokenDoc;

  const retried = await withTransaction(async (session) => {
    const parent = await refreshRetryRepository.findRefreshTokenById(
      { id: tokenDoc._id, orgId: user.orgId },
      session
    );
    const successorHash = parent?.replacedByTokenHash;
    if (!successorHash) return false;
    const successor = await refreshRetryRepository.revokeUnusedSuccessor(
      { orgId: user.orgId, familyId, tokenHash: successorHash },
      session
    );
    if (!successor) return false;
    const repointed = await refreshRetryRepository.repointRotatedToken(
      { id: tokenDoc._id, orgId: user.orgId, fromHash: successorHash, toHash: nextHash },
      session
    );
    if (!repointed) return false;
    await authRepository.createRefreshToken(
      { orgId: user.orgId, userId: user._id, familyId, tokenHash: nextHash, expiresAt },
      session
    );
    return true;
  });
  if (!retried) await revokeFamilyForReuse(familyId);
  observeRefreshGraceRetry();

  return {
    accessToken: signAccessToken(user, config),
    refreshToken: nextRawToken,
    refreshExpiresAt: expiresAt,
  };
}
