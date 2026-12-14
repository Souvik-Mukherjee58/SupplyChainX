import type { AuthUser } from './common.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      validated?: {
        params?: unknown;
        query?: unknown;
        body?: unknown;
      };
    }
  }
}

export {};
