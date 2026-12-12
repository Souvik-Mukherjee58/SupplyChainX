// @ts-check
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { PERMISSIONS } from '../rbac/schema.js';
import { rbacRepository } from '../rbac/repository.js';
import { authRepository } from './repository.js';

const BCRYPT_ROUNDS = 10;

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function generateSlug(name) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'org'}-${suffix}`;
}

function sanitizeUser(user) {
  return {
    id: user._id.toString(),
    orgId: user.orgId.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
  };
}

function signAccessToken(user, config) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      orgId: user.orgId.toString(),
      role: user.role,
      email: user.email,
    },
    config.JWT_ACCESS_SECRET,
    { expiresIn: config.JWT_ACCESS_TTL }
  );
}

export function createAuthService(config) {
  const bcryptRounds = config.NODE_ENV === 'test' ? 4 : BCRYPT_ROUNDS;
  const refreshTtlMs = config.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000;

  async function issueTokenPair({ user, familyId = crypto.randomUUID(), session = null }) {
    const rawRefreshToken = crypto.randomBytes(48).toString('hex');
    const tokenHash = hashToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + refreshTtlMs);

    await authRepository.createRefreshToken(
      {
        orgId: user.orgId,
        userId: user._id,
        familyId,
        tokenHash,
        expiresAt,
      },
      session
    );

    const accessToken = signAccessToken(user, config);
    return { accessToken, rawRefreshToken, expiresAt };
  }

  return {
    async register({ orgName, name, email, password, requestId }) {
      const existing = await authRepository.findUserByEmail(email);
      if (existing) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }

      const passwordHash = await bcrypt.hash(password, bcryptRounds);

      return withTransaction(async (session) => {
        const org = await authRepository.createOrganization(
          { name: orgName, slug: generateSlug(orgName) },
          session
        );

        const user = await authRepository.createUser(
          {
            orgId: org._id,
            name,
            email,
            passwordHash,
            role: 'owner',
          },
          session
        );

        const { accessToken, rawRefreshToken, expiresAt } = await issueTokenPair({ user, session });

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
    },

    async login({ email, password }) {
      const user = await authRepository.findUserByEmail(email);
      if (!user || !user.isActive) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const matches = await bcrypt.compare(password, user.passwordHash);
      if (!matches) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const org = await authRepository.findOrganizationById(user.orgId);
      const { accessToken, rawRefreshToken, expiresAt } = await issueTokenPair({ user });

      return {
        accessToken,
        refreshToken: rawRefreshToken,
        refreshExpiresAt: expiresAt,
        user: sanitizeUser(user),
        organization: org ? { id: org._id.toString(), name: org.name, slug: org.slug } : null,
        permissions: PERMISSIONS[user.role],
      };
    },

    async refresh({ rawRefreshToken }) {
      if (!rawRefreshToken) {
        throw new AppError(401, 'UNAUTHORIZED', 'Missing refresh token');
      }

      const incomingHash = hashToken(rawRefreshToken);
      const tokenDoc = await authRepository.findRefreshTokenByHash(incomingHash);
      if (!tokenDoc) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid refresh token');
      }

      // Reuse detection: if token was already revoked/rotated, revoke entire family!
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

      const nextRawToken = crypto.randomBytes(48).toString('hex');
      const nextHash = hashToken(nextRawToken);
      const expiresAt = new Date(Date.now() + refreshTtlMs);

      await withTransaction(async (session) => {
        await authRepository.markRefreshTokenRotated(
          {
            id: tokenDoc._id,
            replacedByTokenHash: nextHash,
            revokedAt: new Date(),
          },
          session
        );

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
      });

      const accessToken = signAccessToken(user, config);
      return {
        accessToken,
        refreshToken: nextRawToken,
        refreshExpiresAt: expiresAt,
      };
    },

    async logout({ rawRefreshToken }) {
      if (!rawRefreshToken) return;
      const incomingHash = hashToken(rawRefreshToken);
      const tokenDoc = await authRepository.findRefreshTokenByHash(incomingHash);
      if (tokenDoc) {
        await authRepository.revokeTokenFamily(tokenDoc.familyId);
      }
    },

    async acceptInvite({ token, name, password, requestId }) {
      const tokenHash = hashToken(token);
      const invite = await rbacRepository.findInviteByTokenHash(tokenHash);
      if (!invite || invite.acceptedAt || invite.expiresAt.getTime() <= Date.now()) {
        throw new AppError(400, 'INVALID_INVITE', 'Invitation is invalid or expired');
      }

      const existing = await authRepository.findUserByEmail(invite.email);
      if (existing) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }

      const passwordHash = await bcrypt.hash(password, bcryptRounds);

      return withTransaction(async (session) => {
        const user = await authRepository.createUser(
          {
            orgId: invite.orgId,
            name,
            email: invite.email,
            passwordHash,
            role: invite.role,
          },
          session
        );

        await rbacRepository.markInviteAccepted(invite._id, session);

        const { accessToken, rawRefreshToken, expiresAt } = await issueTokenPair({ user, session });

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
    },

    async getMe({ userId, orgId }) {
      const user = await authRepository.findUserByIdAndOrg(userId, orgId);
      if (!user) {
        throw new AppError(404, 'NOT_FOUND', 'User not found');
      }
      const org = await authRepository.findOrganizationById(orgId);
      return {
        user: sanitizeUser(user),
        organization: org ? { id: org._id.toString(), name: org.name, slug: org.slug } : null,
        permissions: PERMISSIONS[user.role],
      };
    },
  };
}
