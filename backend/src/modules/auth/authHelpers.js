// Purpose: Token issuing and refresh-rotation helpers shared by register, login, refresh and invite acceptance.
// @ts-check
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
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
 * @param {{ rawRefreshToken?: string | undefined }} params
 */
export async function validateIncomingRefreshToken({ rawRefreshToken }) {
  if (!rawRefreshToken) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing refresh token');
  }
  const tokenDoc = await authRepository.findRefreshTokenByHash(hashToken(rawRefreshToken));
  if (!tokenDoc) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid refresh token');
  }
  if (tokenDoc.revokedAt) {
    await authRepository.revokeTokenFamily(tokenDoc.familyId);
    throw new AppError(
      401,
      'TOKEN_REUSE_DETECTED',
      'Refresh token reuse detected; session family revoked'
    );
  }
  if (tokenDoc.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, 'UNAUTHORIZED', 'Refresh token expired');
  }
  const user = await authRepository.findUserByIdAndOrg(tokenDoc.userId, tokenDoc.orgId);
  if (!user || !user.isActive) {
    throw new AppError(401, 'UNAUTHORIZED', 'User account is inactive');
  }
  return { tokenDoc, user };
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
  if (!rotated) {
    // Same policy as presenting an already-revoked token: revoke the whole family.
    await authRepository.revokeTokenFamily(tokenDoc.familyId);
    throw new AppError(
      401,
      'TOKEN_REUSE_DETECTED',
      'Refresh token reuse detected; session family revoked'
    );
  }

  return {
    accessToken: signAccessToken(user, config),
    refreshToken: nextRawToken,
    refreshExpiresAt: expiresAt,
  };
}
