// Purpose: BullMQ queue construction with shared retry/backoff options.
// @ts-check
import { Queue } from 'bullmq';
import { parseRedisUrl } from '../config/redis.js';
import { BACKOFF_TYPE, defaultRetryPolicy } from './retryPolicy.js';

export const QUEUE_NAMES = {
  WORKFLOWS: 'supplychainx-workflows',
  DLQ: 'supplychainx-dlq',
};

/** @type {import('bullmq').JobsOptions} */
const DEFAULT_JOB_OPTIONS = {
  // Per-error retry policy (F8): dependency outages get a long bounded window, rejected requests
  // none, anything else the previous 3 attempts at 500 ms exponential.
  attempts: defaultRetryPolicy.maxAttempts,
  backoff: { type: BACKOFF_TYPE },
  removeOnComplete: {
    count: 500,
  },
  removeOnFail: {
    count: 500,
  },
};

/**
 * @param {string} redisUrl
 * @param {import('bullmq').JobsOptions} [overrides]
 */
export function createQueues(redisUrl, overrides = {}) {
  const connection = parseRedisUrl(redisUrl);
  const defaultJobOptions = {
    ...DEFAULT_JOB_OPTIONS,
    ...overrides,
  };

  const workflowsQueue = new Queue(QUEUE_NAMES.WORKFLOWS, {
    connection,
    defaultJobOptions,
  });

  const dlqQueue = new Queue(QUEUE_NAMES.DLQ, {
    connection,
    defaultJobOptions: {
      removeOnComplete: false,
      removeOnFail: false,
    },
  });

  return {
    connection,
    workflowsQueue,
    dlqQueue,
    async close() {
      await Promise.all([workflowsQueue.close(), dlqQueue.close()]);
    },
  };
}
