// Purpose: Business rules for auth; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { PERMISSIONS } from '../rbac/schema.js';
import { rbacRepository } from '../rbac/repository.js';
import {
  generateSlug,
  hashToken,
  issueTokenPair,
  retryLostRotationInTx,
  rotateRefreshTokenInTx,
  sanitizeUser,
  validateIncomingRefreshToken,
} from './authHelpers.js';
import { authRepository } from './repository.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/requests.js').RegisterInput} RegisterInput */
/** @typedef {import('../../types/requests.js').LoginInput} LoginInput */
/** @typedef {import('../../types/requests.js').AcceptInviteInput} AcceptInviteInput */

const BCRYPT_ROUNDS = 10;

/**
 * @typedef {object} AuthRuntimeContext
 * @property {AppConfig} config
 * @property {number} bcryptRounds
 * @property {number} refreshTtlMs
 * @property {number} refreshGraceMs how long a rotated token may be retried (A2, ADR-055)
 * @property {Promise<string>} dummyPasswordHash compared when there is no usable account (A3)
 */

/**
 * @param {AuthRuntimeContext} ctx
 * @param {RegisterInput & { requestId?: string | null | undefined }} params
 */
async function executeRegister(ctx, { orgName, name, email, password, requestId }) {
  const existing = await authRepository.findUserByEmail(email);
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
  }
  const passwordHash = await bcrypt.hash(password, ctx.bcryptRounds);

  return withTransaction(async (session) => {
    const org = await authRepository.createOrganization(
      { name: orgName, slug: generateSlug(orgName) },
      session
    );
    const user = await authRepository.createUser(
      { orgId: org._id, name, email, passwordHash, role: 'owner' },
      session
    );
    const { accessToken, rawRefreshToken, expiresAt } = await issueTokenPair({
      user,
      config: ctx.config,
      refreshTtlMs: ctx.refreshTtlMs,
      session,
    });
    await auditService.record(
      {
        orgId: org._id,
        actorUserId: user._id,
        actorRole: user.role,
        action: 'org.register',
        resource: 'org',
        resourceId: org._id,
        details: { orgName: org.name },
        requestId,
      },
      session
    );
    return {
      accessToken,
      refreshToken: rawRefreshToken,
      refreshExpiresAt: expiresAt,
      user: sanitizeUser(user),
      organization: { id: org._id.toString(), name: org.name, slug: org.slug },
      permissions: PERMISSIONS[user.role],
    };
  });
}

/**
 * @param {AuthRuntimeContext} ctx
 * @param {LoginInput} params
 */
async function executeLogin(ctx, { email, password }) {
  const user = await authRepository.findUserByEmail(email);
  const usable = Boolean(user && user.isActive);
  // A3 (ADR-056): an unknown or inactive account is compared against a dummy hash of the same
  // cost, so every failed login does the same bcrypt work and its timing reveals nothing.
  const hash = user && usable ? user.passwordHash : await ctx.dummyPasswordHash;
  const matches = await bcrypt.compare(password, hash);
  if (!user || !usable || !matches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
  const org = await authRepository.findOrganizationById(user.orgId);
  const { accessToken, rawRefreshToken, expiresAt } = await issueTokenPair({
    user,
    config: ctx.config,
    refreshTtlMs: ctx.refreshTtlMs,
  });
  return {
    accessToken,
    refreshToken: rawRefreshToken,
    refreshExpiresAt: expiresAt,
    user: sanitizeUser(user),
    organization: org ? { id: org._id.toString(), name: org.name, slug: org.slug } : null,
    permissions: PERMISSIONS[user.role],
  };
}

/**
 * @param {AuthRuntimeContext} ctx
 * @param {{ rawRefreshToken?: string | undefined }} params
 */
async function executeRefresh(ctx, { rawRefreshToken }) {
  const { tokenDoc, user, isRetry } = await validateIncomingRefreshToken({
    rawRefreshToken,
    graceMs: ctx.refreshGraceMs,
  });
  const rotate = isRetry ? retryLostRotationInTx : rotateRefreshTokenInTx;
  return rotate({ tokenDoc, user, config: ctx.config, refreshTtlMs: ctx.refreshTtlMs });
}

/** @param {{ rawRefreshToken?: string | undefined }} params */
async function executeLogout({ rawRefreshToken }) {
  if (!rawRefreshToken) return;
  const tokenDoc = await authRepository.findRefreshTokenByHash(hashToken(rawRefreshToken));
  if (tokenDoc) {
    await authRepository.revokeTokenFamily(tokenDoc.familyId);
  }
}

/**
 * @param {AuthRuntimeContext} ctx
 * @param {AcceptInviteInput & { requestId?: string | null | undefined }} params
 */
async function executeAcceptInvite(ctx, { token, name, password, requestId }) {
  const invite = await rbacRepository.findInviteByTokenHash(hashToken(token));
  if (!invite || invite.acceptedAt || invite.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'INVALID_INVITE', 'Invitation is invalid or expired');
  }
  const existing = await authRepository.findUserByEmail(invite.email);
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
  }
  const passwordHash = await bcrypt.hash(password, ctx.bcryptRounds);

  return withTransaction(async (session) => {
    const user = await authRepository.createUser(
      { orgId: invite.orgId, name, email: invite.email, passwordHash, role: invite.role },
      session
    );
    await rbacRepository.markInviteAccepted(invite._id, session);
    const { accessToken, rawRefreshToken, expiresAt } = await issueTokenPair({
      user,
      config: ctx.config,
      refreshTtlMs: ctx.refreshTtlMs,
      session,
    });
    await auditService.record(
      {
        orgId: invite.orgId,
        actorUserId: user._id,
        actorRole: user.role,
        action: 'user.accept_invite',
        resource: 'users',
        resourceId: user._id,
        details: { email: user.email, role: user.role },
        requestId,
      },
      session
    );
    const org = await authRepository.findOrganizationById(user.orgId);
    return {
      accessToken,
      refreshToken: rawRefreshToken,
      refreshExpiresAt: expiresAt,
      user: sanitizeUser(user),
      organization: org ? { id: org._id.toString(), name: org.name, slug: org.slug } : null,
      permissions: PERMISSIONS[user.role],
    };
  });
}

/** @param {{ userId: IdLike, orgId: IdLike }} params */
async function executeGetMe({ userId, orgId }) {
  const user = await authRepository.findUserByIdAndOrg(userId, orgId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
  const org = await authRepository.findOrganizationById(orgId);
  return {
    user: sanitizeUser(user),
    organization: org ? { id: org._id.toString(), name: org.name, slug: org.slug } : null,
    permissions: PERMISSIONS[user.role],
  };
}

/** @param {AppConfig} config */
export function createAuthService(config) {
  const bcryptRounds = config.NODE_ENV === 'test' ? 4 : BCRYPT_ROUNDS;
  /** @type {AuthRuntimeContext} */
  const ctx = {
    config,
    bcryptRounds,
    // Made once per service, at startup, of a random secret nobody knows.
    dummyPasswordHash: bcrypt.hash(crypto.randomBytes(32).toString('hex'), bcryptRounds),
    refreshTtlMs: config.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
    refreshGraceMs: config.REFRESH_REUSE_GRACE_SECONDS * 1000,
  };

  return {
    /** @param {RegisterInput & { requestId?: string | null | undefined }} params */
    register: (params) => executeRegister(ctx, params),
    /** @param {LoginInput} params */
    login: (params) => executeLogin(ctx, params),
    /** @param {{ rawRefreshToken?: string | undefined }} params */
    refresh: (params) => executeRefresh(ctx, params),
    logout: executeLogout,
    /** @param {AcceptInviteInput & { requestId?: string | null | undefined }} params */
    acceptInvite: (params) => executeAcceptInvite(ctx, params),
    getMe: executeGetMe,
  };
}
