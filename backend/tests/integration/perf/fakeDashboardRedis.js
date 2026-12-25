// Purpose: An in-memory Redis double for the dashboard cache tests (overnight-6 P1): hashes with TTLs, SET NX PX, and the two Lua scripts the cache runs, emulated by what they do; a hook runs code right after a given HGET, to place a write inside a race window. Time is Date.now(), which the tests control.

/** @typedef {{ fields: Map<string, string>, value: string | null, expiresAt: number | null }} Entry */

export function fakeRedis() {
  /** @type {Map<string, Entry>} */
  const store = new Map();
  /** @type {Map<string, { count: number, at: number, run: () => Promise<unknown> }>} */
  const hooks = new Map();

  /** @param {string} key */
  function live(key) {
    const entry = store.get(key);
    if (entry && entry.expiresAt !== null && Date.now() >= entry.expiresAt) store.delete(key);
    return store.get(key) ?? null;
  }
  /** @param {string} key */
  function hash(key) {
    const entry = live(key) ?? { fields: new Map(), value: null, expiresAt: null };
    store.set(key, entry);
    return entry;
  }
  /** Emulates STORE_IF_NEWER and RELEASE_IF_OWNER in lastKnown.js. */
  function evalScript(/** @type {string} */ script, /** @type {any[]} */ [key, ...args]) {
    if (script.includes('PEXPIRE')) {
      const [field, startedAt, entry, ttlMs] = args;
      const at = live(key)?.fields.get(`${field}:at`);
      if (at && Number(at) >= Number(startedAt)) return 0;
      const h = hash(key);
      h.fields.set(field, entry);
      h.fields.set(`${field}:at`, String(startedAt));
      h.expiresAt = Date.now() + Number(ttlMs);
      return 1;
    }
    if (live(key)?.value === args[0]) {
      store.delete(key);
      return 1;
    }
    return 0;
  }

  return {
    status: 'ready',
    /** @param {string} key @param {string} field */
    field: (key, field) => live(key)?.fields.get(field) ?? null,
    /** Run `run` right after the `at`-th HGET of `key`. */
    afterHget(
      /** @type {string} */ key,
      /** @type {number} */ at,
      /** @type {() => Promise<unknown>} */ run
    ) {
      hooks.set(key, { count: 0, at, run });
    },
    async hget(/** @type {string} */ key, /** @type {string} */ field) {
      const value = live(key)?.fields.get(field) ?? null;
      const hook = hooks.get(key);
      if (hook && ++hook.count === hook.at) await hook.run();
      return value;
    },
    async hset(
      /** @type {string} */ key,
      /** @type {string} */ field,
      /** @type {string} */ value
    ) {
      hash(key).fields.set(field, value);
      return 1;
    },
    async expire(/** @type {string} */ key, /** @type {number} */ seconds) {
      const entry = live(key);
      if (entry) entry.expiresAt = Date.now() + seconds * 1000;
      return entry ? 1 : 0;
    },
    async del(/** @type {string} */ key) {
      return store.delete(key) ? 1 : 0;
    },
    async call(/** @type {string} */ command, /** @type {any[]} */ ...args) {
      if (command === 'EVAL') return evalScript(args[0], args.slice(2));
      const [key, value, , , ms] = args;
      if (live(key)) return null;
      store.set(key, { fields: new Map(), value, expiresAt: Date.now() + Number(ms) });
      return 'OK';
    },
  };
}
