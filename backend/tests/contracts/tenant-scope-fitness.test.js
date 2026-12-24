// Purpose: Fitness test: every Mongoose query in a repository must filter by orgId, apart from a short, reasoned allowlist of deliberately cross-org lookups.
import fs from 'node:fs';
import path from 'node:path';
import * as acorn from 'acorn';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(process.cwd(), 'src');
const QUERY_METHODS = new Set([
  'find',
  'findOne',
  'findById',
  'findByIdAndUpdate',
  'findByIdAndDelete',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
  'replaceOne',
  'countDocuments',
  'aggregate',
  'distinct',
  'exists',
]);
const SCOPE_HELPERS = new Set(['scopedOrgFilter', 'scopedByIdFilter']);

/**
 * Queries that are cross-org on purpose. Key: `<module>/<file>:<Model>.<method>`.
 * Every entry must still exist, so a removed exception cannot linger.
 */
const ALLOWED_UNSCOPED = {
  'auth/repository.js:Organization.findById':
    'Loads the caller’s own organisation; the id is the orgId taken from the verified token.',
  'auth/repository.js:User.findOne':
    'Login looks a user up by globally unique email before any org is known.',
  'auth/repository.js:RefreshToken.findOne':
    'Refresh tokens are found by the SHA-256 of a secret only the holder has.',
  'auth/repository.js:RefreshToken.findOneAndUpdate':
    'Revokes the token row just found by its secret hash (by _id, only while still live: F6).',
  'auth/repository.js:PasswordResetToken.findOne':
    'Reset tokens are found by the SHA-256 of a secret only the holder has; the org comes from the row (F16).',
  'auth/repository.js:RefreshToken.updateMany':
    'Reuse detection revokes a whole token family, which belongs to one user.',
  'rbac/repository.js:Invite.findOne':
    'Invite acceptance happens before sign-in and is keyed by the invite token hash.',
  'rbac/repository.js:Invite.findByIdAndUpdate':
    'Marks the invite just found by its token hash as accepted.',
  'queues/repository.js:OutboxEvent.updateOne':
    'The worker settles outbox rows for every org; rows are addressed by _id.',
  'queues/outboxRecovery.repository.js:OutboxEvent.find':
    'The shared outbox relay recovers events stuck as DISPATCHED across orgs (audit A3); each reset is org-scoped.',
  'queues/repository.js:OutboxEvent.aggregate':
    'The outbox poller picks dispatchable events for all orgs; aggregate keys embed the orgId.',
  'queues/repository.js:OutboxEvent.countDocuments':
    'Infra metrics count pending outbox rows across orgs (token-protected /metrics only).',
  'queues/repository.js:OutboxEvent.findOne':
    'Infra metrics read the oldest pending outbox timestamp across orgs.',
  'queues/repository.js:DeadLetterRecord.countDocuments':
    'Infra metrics count dead letters across orgs; the DLQ API itself is org-scoped.',
  'queues/repository.js:ProcessedJob.findOne':
    'Worker idempotency ledger keyed by the unique job key; never exposed through the API.',
  'queues/repository.js:ProcessedJob.deleteOne':
    'Worker idempotency ledger cleanup by the same unique job key.',
};

/** @param {string} dir @returns {string[]} */
function repositoryFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return repositoryFiles(full);
    return /repository\.js$/.test(entry.name) ? [full] : [];
  });
}

/**
 * @param {any} node
 * @param {(node: any, ancestors: any[]) => void} visit
 * @param {any[]} [ancestors]
 */
function walk(node, visit, ancestors = []) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, ancestors);
  const next = [...ancestors, node];
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit, next));
    else if (value && typeof value.type === 'string') walk(value, visit, next);
  }
}

/** @param {any} fn @param {string} name */
function findDeclaration(fn, name) {
  /** @type {any} */
  let found = null;
  walk(fn, (n) => {
    if (
      !found &&
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.id.name === name
    ) {
      found = n.init;
    }
  });
  return found;
}

/** @param {any} node */
function hasOrgKey(node) {
  return node.properties.some(
    (/** @type {any} */ p) =>
      p.type === 'Property' && !p.computed && (p.key.name === 'orgId' || p.key.value === 'orgId')
  );
}

/** Functions declared at the top level of the file being scanned, by name. */
/** @type {Map<string, any>} */
let localFunctions = new Map();

/**
 * True when every `return` of a local helper returns a scoped filter.
 * @param {any} fn
 * @param {number} depth
 */
function returnsScoped(fn, depth) {
  /** @type {any[]} */
  const returns = [];
  walk(fn.body, (n) => {
    if (n.type === 'ReturnStatement') returns.push(n.argument);
  });
  return returns.length > 0 && returns.every((r) => isScoped(r, fn, depth));
}

/** @typedef {(node: any, fn: any, depth: number) => boolean} ScopeCheck */

/** @type {Record<string, ScopeCheck>} */
const SCOPE_CHECKS = {
  CallExpression(node, _fn, depth) {
    if (node.callee.type !== 'Identifier') return false;
    if (SCOPE_HELPERS.has(node.callee.name)) return true;
    const helper = localFunctions.get(node.callee.name);
    return Boolean(helper && returnsScoped(helper, depth + 1));
  },
  ConditionalExpression(node, fn, depth) {
    return isScoped(node.consequent, fn, depth + 1) && isScoped(node.alternate, fn, depth + 1);
  },
  ObjectExpression(node, fn, depth) {
    const spreadsScoped = node.properties.some(
      (/** @type {any} */ p) => p.type === 'SpreadElement' && isScoped(p.argument, fn, depth + 1)
    );
    return hasOrgKey(node) || spreadsScoped;
  },
  ArrayExpression(node, fn, depth) {
    // An aggregate pipeline is scoped when its first stage is a scoped $match.
    const first = node.elements[0];
    const match = first?.type === 'ObjectExpression' ? first.properties[0] : null;
    return Boolean(match && match.key?.name === '$match' && isScoped(match.value, fn, depth + 1));
  },
  Identifier(node, fn, depth) {
    return isScoped(findDeclaration(fn, node.name), fn, depth + 1);
  },
};

/**
 * True when `node` is provably an org-scoped filter or pipeline.
 * @param {any} node
 * @param {any} fn enclosing function, for resolving identifiers
 * @param {number} [depth]
 * @returns {boolean}
 */
function isScoped(node, fn, depth = 0) {
  const check = node && depth <= 5 ? SCOPE_CHECKS[node.type] : undefined;
  return check ? check(node, fn, depth) : false;
}

function scanQueries() {
  /** @type {Array<{ key: string, line: number, scoped: boolean }>} */
  const queries = [];
  for (const file of repositoryFiles(SRC)) {
    const source = fs.readFileSync(file, 'utf8');
    const ast = acorn.parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      locations: true,
    });
    const rel = path.relative(SRC, file).split(path.sep).slice(-2).join('/');
    localFunctions = new Map(
      ast.body
        .filter((/** @type {any} */ n) => n.type === 'FunctionDeclaration')
        .map((/** @type {any} */ n) => [n.id.name, n])
    );
    walk(ast, (node, ancestors) => {
      const callee = node.type === 'CallExpression' ? node.callee : null;
      if (
        callee?.type !== 'MemberExpression' ||
        callee.object.type !== 'Identifier' ||
        !/^[A-Z]/.test(callee.object.name) ||
        !QUERY_METHODS.has(callee.property.name)
      ) {
        return;
      }
      const fn = [...ancestors].reverse().find((a) => /Function/.test(a.type)) ?? ast;
      queries.push({
        key: `${rel}:${callee.object.name}.${callee.property.name}`,
        line: node.loc.start.line,
        scoped: isScoped(node.arguments[0], fn),
      });
    });
  }
  return queries;
}

describe('tenant scope fitness', () => {
  const queries = scanQueries();

  it('finds the repository queries it is meant to check', () => {
    expect(queries.length).toBeGreaterThan(60);
  });

  it('every repository query filters by orgId unless allowlisted with a reason', () => {
    const unscoped = queries
      .filter((q) => !q.scoped && !Object.hasOwn(ALLOWED_UNSCOPED, q.key))
      .map((q) => `${q.key} (line ${q.line})`);
    expect(unscoped).toEqual([]);
  });

  it('every allowlisted exception still exists and is still unscoped', () => {
    const unscopedKeys = new Set(queries.filter((q) => !q.scoped).map((q) => q.key));
    const stale = Object.keys(ALLOWED_UNSCOPED).filter((key) => !unscopedKeys.has(key));
    expect(stale).toEqual([]);
  });

  it('recognises scoped and unscoped filter shapes', () => {
    const parse = (/** @type {string} */ code) =>
      acorn.parse(`function f(){ ${code} }`, { ecmaVersion: 'latest' }).body[0];
    const arg = (/** @type {any} */ fn) => fn.body.body.at(-1).expression.arguments[0];
    const cases = [
      ['M.find(scopedOrgFilter(o))', true],
      ['M.find({ orgId, a: 1 })', true],
      ['M.find({ ...scopedByIdFilter(i, o) })', true],
      ['const f = { orgId: x }; M.find(f)', true],
      ['M.aggregate([{ $match: { orgId: x } }, { $group: {} }])', true],
      ['M.find({ status: 1 })', false],
      ['M.find(filter)', false],
      ['M.aggregate([{ $group: {} }, { $match: { orgId: x } }])', false],
      ['M.findById(id)', false],
      ['const q = c ? { orgId } : { _id: i, orgId }; M.findOne(q)', true],
      ['const q = c ? { orgId } : { _id: i }; M.findOne(q)', false],
    ];
    for (const [code, expected] of cases) {
      const fn = parse(String(code));
      expect([code, isScoped(arg(fn), fn)]).toEqual([code, expected]);
    }
  });
});
