#!/usr/bin/env node
/**
 * Purpose: Keep every production source file self-describing — JS/TS need a `Purpose:` line in the first four lines, Python a module docstring.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.venv', '__pycache__']);
const JS_ROOTS = ['backend/src', 'frontend/src', 'shared', 'scripts'];
const PY_ROOTS = ['ml-service/app', 'ml-service/scripts'];

/** @param {string} rel @param {RegExp} ext @returns {string[]} repo-relative files */
function walk(rel, ext) {
  return fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(rel, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : walk(child, ext);
    return ext.test(entry.name) ? [child] : [];
  });
}

/** @param {string} file */
function head(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').slice(0, 4).join('\n');
}

const missing = [
  ...JS_ROOTS.flatMap((r) => walk(r, /\.(js|jsx|mjs|ts)$/)).filter(
    (f) => !head(f).includes('Purpose:')
  ),
  ...PY_ROOTS.flatMap((r) => walk(r, /\.py$/)).filter((f) => {
    const text = head(f).trimStart();
    return !(text.startsWith('"""') || text.startsWith("'''"));
  }),
];

if (missing.length) {
  console.error(`purpose:check failed — ${missing.length} file(s) lack a purpose comment:`);
  for (const f of missing) console.error(` - ${f}`);
  process.exit(1);
}
console.log('purpose:check passed');
