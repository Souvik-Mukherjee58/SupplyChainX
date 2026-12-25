// Purpose: J5 / audit-1 F23. A MongoDB session runs one operation at a time: the driver does not support concurrent operations on one transaction session. No function that takes a session may run its queries through Promise.all; they must be awaited one after another.
import fs from 'node:fs';
import path from 'node:path';
import * as acorn from 'acorn';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(process.cwd(), 'src');

/** @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

/** Whether a parameter list declares `session` (plain, defaulted or destructured). */
function takesSession(/** @type {any[]} */ params) {
  return JSON.stringify(params, (k, v) => (k === 'start' || k === 'end' ? undefined : v)).includes(
    '"name":"session"'
  );
}

const isPromiseAll = (/** @type {any} */ node) =>
  node.type === 'CallExpression' &&
  node.callee.type === 'MemberExpression' &&
  node.callee.object.name === 'Promise' &&
  node.callee.property.name === 'all';

/** Promise.all calls inside a function that takes a session, as file:line. */
function concurrentSessionCalls(/** @type {string} */ file) {
  const source = fs.readFileSync(file, 'utf8');
  const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  /** @type {string[]} */
  const found = [];
  /** @param {any} node @param {boolean} inSessionFn */
  const walk = (node, inSessionFn) => {
    if (!node || typeof node.type !== 'string') return;
    const isFn = /Function/.test(node.type);
    const scoped = isFn ? takesSession(node.params) : inSessionFn;
    if (scoped && isPromiseAll(node)) {
      found.push(`${path.relative(SRC, file).split(path.sep).join('/')}:${node.loc.start.line}`);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => walk(child, scoped));
      else if (value && typeof value === 'object') walk(value, scoped);
    }
  };
  walk(ast, false);
  return found;
}

describe('one operation at a time on a session (F23)', () => {
  it('no function taking a session uses Promise.all', () => {
    expect(sourceFiles(SRC).flatMap(concurrentSessionCalls)).toEqual([]);
  });
});
