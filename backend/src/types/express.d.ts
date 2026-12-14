// Purpose: Augments Express Request and Locals with the auth user, validated input and injected dependencies.
import type { RequestHandler } from 'express';
import type { Server } from 'socket.io';
import type { AuthUser, RedisClientLike, WorkflowQueueLike } from './common.js';

declare global {
  namespace Express {
    interface Locals {
      requestId?: string | null;
      workflowsQueue?: WorkflowQueueLike | null;
      onOutboxEvents?: ((events: unknown[]) => Promise<unknown> | void) | null;
      redisClient?: RedisClientLike | null;
      userRateLimiter?: RequestHandler | null;
      io?: Server | null;
    }

    interface Request {
      id?: string;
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
