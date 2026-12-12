import { Queue } from 'bullmq';
import { parseRedisUrl } from '../config/redis.js';

export const QUEUE_NAMES = {
  WORKFLOWS: 'supplychainx-workflows',
  DLQ: 'supplychainx-dlq',
};

export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 500,
  },
  removeOnComplete: {
    count: 500,
  },
  removeOnFail: {
    count: 500,
  },
};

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
