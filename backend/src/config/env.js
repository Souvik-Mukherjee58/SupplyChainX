// Purpose: The only reader of process.env: validates configuration once at startup so bad config fails fast.
// @ts-check
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOOLEAN_STRINGS } from '@supplychainx/shared/domain';
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
  JWT_ACCESS_TTL: z.string().min(1).default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // A2 (ADR-055): seconds after a rotation in which the old refresh token may be presented again,
  // as the retry of a lost reply, while its successor is unused. 0 turns the window off.
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(60).default(20),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  // Platforms such as Render hand over a bare host:port (fromService hostport); without a scheme
  // URL parsing reads "host:" as the scheme and every fetch fails, so it is read as http.
  ML_SERVICE_URL: z
    .string()
    .default('http://localhost:8000')
    .transform((v) => (v.includes('://') ? v : `http://${v}`))
    .pipe(z.url({ protocol: /^https?$/ })),
  ML_INTERNAL_TOKEN: z.string().min(8, 'ML_INTERNAL_TOKEN is required'),
  ML_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  METRICS_TOKEN: z.string().optional().default(''),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  // Sign-ups per IP per hour (review R15); unset means the same as AUTH_RATE_LIMIT_MAX.
  AUTH_REGISTER_RATE_LIMIT_MAX: z.coerce.number().int().positive().optional(),
  API_RATE_LIMIT_IP: z.coerce.number().int().positive().default(600),
  API_RATE_LIMIT_USER: z.coerce.number().int().positive().default(300),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  // SameSite of the refresh cookie. 'none' is for a web app served from another site (the free
  // Render layout puts the static site and the API on different onrender.com subdomains, which are
  // different sites); such a cookie is always Secure.
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  // Run the BullMQ worker inside the API process (free-tier deploy with no separate worker).
  WORKER_IN_PROCESS: z
    .enum(BOOLEAN_STRINGS)
    .default('false')
    .transform((v) => v === 'true'),
  // A1: SMTP for password reset emails. No SMTP_HOST means no mail is sent (the logging
  // delivery); Compose points it at Mailpit, production needs a real provider (OWNER-TASKS.md).
  SMTP_HOST: z.string().trim().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .enum(BOOLEAN_STRINGS)
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_FROM: z.string().trim().default(''),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
});

/** An address, alone or inside a display name: `no-reply@x.test` or `App <no-reply@x.test>`. */
const FROM_ADDRESS = /^(?:[^<>]*<[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/;

/**
 * A1: an SMTP setup is complete or absent, never half there; found at startup, not on the first
 * reset email.
 * @param {z.infer<typeof envSchema>} env
 * @returns {string[]}
 */
function smtpConfigProblems(env) {
  const problems = [];
  if (!env.SMTP_HOST) {
    if (env.SMTP_FROM || env.SMTP_USER || env.SMTP_PASSWORD) {
      problems.push('SMTP_HOST: is required when other SMTP settings are set');
    }
    return problems;
  }
  if (!FROM_ADDRESS.test(env.SMTP_FROM)) {
    problems.push('SMTP_FROM: must be an email address when SMTP_HOST is set');
  }
  if (env.SMTP_USER && !env.SMTP_PASSWORD) {
    problems.push('SMTP_PASSWORD: is required when SMTP_USER is set');
  }
  if (env.SMTP_PASSWORD && !env.SMTP_USER) {
    problems.push('SMTP_USER: is required when SMTP_PASSWORD is set');
  }
  return problems;
}

/**
 * Load the first `.env` found in `cwd` or its parent into process.env (existing values win).
 * @param {string} [cwd]
 */
export function loadEnvFileIfPresent(cwd = process.cwd()) {
  const candidates = [resolve(cwd, '.env'), resolve(cwd, '..', '.env')];
  for (const filePath of candidates) {
    if (existsSync(filePath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(filePath);
      break;
    }
  }
}

export function loadConfig(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const smtpProblems = smtpConfigProblems(parsed.data);
  if (smtpProblems.length > 0) {
    throw new Error(`Invalid environment configuration: ${smtpProblems.join('; ')}`);
  }
  return parsed.data;
}

/**
 * Secrets the API must not start without in production. The worker shares the config but serves
 * no metrics, so this is checked by the API's startServer rather than by the schema.
 * @param {{ NODE_ENV: string, METRICS_TOKEN: string }} config
 */
export function assertProductionSecrets(config) {
  if (config.NODE_ENV === 'production' && config.METRICS_TOKEN.length < 16) {
    throw new Error('METRICS_TOKEN must be set (16+ characters) in production');
  }
}

export function loadRuntimeConfig() {
  loadEnvFileIfPresent();
  return loadConfig(process.env);
}
