// Purpose: Retry policy for workflow jobs (F8). A dependency outage (error.retryable === true, e.g. the ML service refusing connections, timing out or answering 5xx) backs off exponentially for a bounded long window, so a short outage does not dead-letter work. A rejected request (error.retryable === false, e.g. a 4xx validation error) fails at once. Any other error keeps the previous policy: 3 attempts, 500 ms exponential.
// @ts-check

/** BullMQ backoff type that routes to this policy (registered on the worker). */
export const BACKOFF_TYPE = 'supplychainx';

/** Dependency outages: 1 s, 2 s, 4 s ... capped at 5 min, 15 attempts (about 33.5 minutes). */
export const DEPENDENCY_RETRY = Object.freeze({
  baseDelayMs: 1000,
  maxDelayMs: 5 * 60_000,
  maxAttempts: 15,
});

/** Every other error: the previous queue defaults. */
export const OTHER_RETRY = Object.freeze({ baseDelayMs: 500, maxAttempts: 3 });

/**
 * @typedef {{ baseDelayMs: number, maxDelayMs: number, maxAttempts: number }} DependencyRetry
 * @typedef {{ baseDelayMs: number, maxAttempts: number }} OtherRetry
 */

/** @param {unknown} err */
const retryableFlag = (err) =>
  err && typeof err === 'object' && 'retryable' in err ? err.retryable : undefined;

/**
 * @param {{ dependency?: DependencyRetry, other?: OtherRetry }} [settings]
 */
export function createRetryPolicy({ dependency = DEPENDENCY_RETRY, other = OTHER_RETRY } = {}) {
  /**
   * Delay before the next attempt, or -1 for no further attempt.
   * @param {number} attemptsMade attempts made so far, including the one that just failed
   * @param {unknown} err
   */
  const delayMs = (attemptsMade, err) => {
    const retryable = retryableFlag(err);
    if (retryable === false) return -1;
    if (retryable === true) {
      if (attemptsMade >= dependency.maxAttempts) return -1;
      return Math.min(dependency.baseDelayMs * 2 ** (attemptsMade - 1), dependency.maxDelayMs);
    }
    if (attemptsMade >= other.maxAttempts) return -1;
    return other.baseDelayMs * 2 ** (attemptsMade - 1);
  };
  return {
    /** The job's `attempts` option: the larger of the two limits; delayMs stops earlier. */
    maxAttempts: Math.max(dependency.maxAttempts, other.maxAttempts),
    delayMs,
    /** BullMQ `settings.backoffStrategy` signature. */
    backoffStrategy: (
      /** @type {number} */ attemptsMade,
      /** @type {unknown} */ _type,
      /** @type {unknown} */ err
    ) => delayMs(attemptsMade, err),
  };
}

export const defaultRetryPolicy = createRetryPolicy();

/** Total time a dependency outage is retried before the job is dead-lettered. */
export function dependencyRetryWindowMs(dependency = DEPENDENCY_RETRY) {
  let total = 0;
  for (let n = 1; n < dependency.maxAttempts; n += 1) {
    total += Math.min(dependency.baseDelayMs * 2 ** (n - 1), dependency.maxDelayMs);
  }
  return total;
}

/**
 * Whether a failed job gets no further attempt: its attempts are spent, or the policy will not
 * retry this error. The policy only governs jobs using its backoff type; a job with an explicit
 * backoff keeps BullMQ's.
 * @param {{ attemptsMade: number, opts?: { attempts?: number, backoff?: unknown } }} job
 * @param {unknown} err
 * @param {ReturnType<typeof createRetryPolicy>} [policy]
 */
export function isFinalFailure(job, err, policy = defaultRetryPolicy) {
  if (job.attemptsMade >= (job.opts?.attempts ?? 1)) return true;
  const backoff = job.opts?.backoff;
  const usesPolicy =
    typeof backoff === 'object' &&
    backoff !== null &&
    'type' in backoff &&
    backoff.type === BACKOFF_TYPE;
  return usesPolicy && policy.delayMs(job.attemptsMade, err) === -1;
}
