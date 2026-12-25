// Purpose: Idempotency-Keys for the writes the backend deduplicates (audit-1 F10): one key per pending submission, reused when the same submission is retried after a failure (the client timed out while the server committed), dropped on success so the next submission gets a new one.
// @ts-check
import { useState } from 'react';

/** @param {string} prefix */
export function createIdempotencyKeys(prefix) {
  /** @type {Map<string, string>} */
  const pending = new Map();
  /** @param {string} path @param {unknown} body */
  const id = (path, body) => `${path} ${JSON.stringify(body)}`;
  return {
    /**
     * The headers for this submission: the key it already has, or a new one.
     * @param {string} path
     * @param {unknown} body
     */
    headersFor(path, body) {
      let key = pending.get(id(path, body));
      if (!key) {
        key = `${prefix}-${crypto.randomUUID()}`;
        pending.set(id(path, body), key);
      }
      return { 'Idempotency-Key': key };
    },
    /**
     * The submission succeeded: an identical one later is a new submission.
     * @param {string} path
     * @param {unknown} body
     */
    settle(path, body) {
      pending.delete(id(path, body));
    },
  };
}

/**
 * One key store per component instance.
 * @param {string} prefix
 */
export function useIdempotencyKeys(prefix) {
  const [keys] = useState(() => createIdempotencyKeys(prefix));
  return keys;
}
