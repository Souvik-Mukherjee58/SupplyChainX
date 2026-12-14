// Purpose: Pino logger factory with redaction so secrets never reach log sinks.
// @ts-check
import pino from 'pino';

/**
 * @param {'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'} [level]
 * @returns {import('pino').Logger}
 */
export function createLogger(level = 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.tokenHash',
        '*.refreshToken',
        '*.accessToken',
        '*.secret',
      ],
      censor: '[REDACTED]',
    },
  });
}
