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
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  ML_SERVICE_URL: z.string().url().default('http://localhost:8000'),
  ML_INTERNAL_TOKEN: z.string().min(8, 'ML_INTERNAL_TOKEN is required'),
  ML_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  METRICS_TOKEN: z.string().optional().default(''),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  API_RATE_LIMIT_IP: z.coerce.number().int().positive().default(600),
  API_RATE_LIMIT_USER: z.coerce.number().int().positive().default(300),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  // Run the BullMQ worker inside the API process (free-tier deploy with no separate worker).
  WORKER_IN_PROCESS: z
    .enum(BOOLEAN_STRINGS)
    .default('false')
    .transform((v) => v === 'true'),
});

export function loadEnvFileIfPresent() {
  const candidates = [resolve(process.cwd(), '.env'), resolve(process.cwd(), '..', '.env')];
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
