// Purpose: In-process FIFO locks per key (J2), so writes to one hot row from this process queue instead of colliding in MongoDB and backing off: each waits its turn, with a deadline.
// @ts-check
import { AppError } from './errors.js';

/** key -> promise that settles when the current tail of that key's queue releases. */
const tails = new Map();

/**
 * Wait for `key`, at most `timeoutMs`. Returns the release function.
 * @param {string} key
 * @param {number} timeoutMs
 * @returns {Promise<() => void>}
 */
async function acquire(key, timeoutMs) {
  const previous = tails.get(key) ?? Promise.resolve();
  /** @type {() => void} */
  let release = () => {};
  const mine = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  const tail = previous.then(() => mine);
  tails.set(key, tail);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
  });
  const ready = await Promise.race([previous.then(() => true), timedOut]);
  clearTimeout(timer);
  const done = () => {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  };
  if (!ready) {
    // Keep the queue intact: give up our place as soon as it comes.
    previous.then(done);
    throw new AppError(503, 'SERVICE_UNAVAILABLE', 'This stock row is busy; retry shortly', {
      reason: 'row_queue_timeout',
    });
  }
  return done;
}

/**
 * Run `fn` holding every key (taken in sorted order, so two callers never wait on each other in
 * a cycle). `fn` receives the milliseconds spent waiting, so it can shorten its own budget.
 * @template T
 * @param {string[]} keys
 * @param {number} timeoutMs
 * @param {(waitedMs: number) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withKeyedLocks(keys, timeoutMs, fn) {
  const started = Date.now();
  /** @type {Array<() => void>} */
  const releases = [];
  try {
    for (const key of [...new Set(keys)].sort()) {
      releases.push(await acquire(key, timeoutMs - (Date.now() - started)));
    }
    return await fn(Date.now() - started);
  } finally {
    for (const release of releases.reverse()) release();
  }
}
