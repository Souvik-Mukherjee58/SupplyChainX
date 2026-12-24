// Purpose: Zod request schemas for auth; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';

export const registerSchema = z.object({
  orgName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(128),
});

export const acceptInviteSchema = z.object({
  token: z.string().trim().min(16),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(8).max(128),
});

export const requestPasswordResetSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export const confirmPasswordResetSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(8).max(128),
});
