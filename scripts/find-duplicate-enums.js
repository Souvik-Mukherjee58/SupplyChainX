#!/usr/bin/env node
/**
 * Purpose: Find closed sets of string literals (statuses, roles, units, currencies) defined in more than one place across backend, frontend, shared and the ML service.
 *
 * Usage: `node scripts/find-duplicate-enums.js` prints a report; `--check` exits 1 when any set of 2+ literals is defined in 2+ files.
 * A set counts as duplicated when two literal lists share the same members, ignoring order.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['shared', 'backend/src', 'frontend/src', 'ml-service/app'];
const EXTENSIONS = new Set(['.js', '.jsx', '.py']);

const OPENERS = new Set(['[', '(']);
const CLOSERS = new Set([']', ')']);
const QUOTES = new Set(["'", '"']);
const SPACE = new Set([' ', '\t', '\r', '\n']);
const MAX_LITERAL = 60;

/**
 * Read one quoted literal whose opening quote is at `start`.
 * @param {string} source
 * @param {number} start
 * @returns {{ value: string, next: number } | null}
 */
function readQuoted(source, start) {
  const close = source.indexOf(source.charAt(start), start + 1);
  if (close === -1) return null;
  const value = source.slice(start + 1, close);
  const plausible = value.length > 0 && value.length <= MAX_LITERAL && !value.includes('\n');
  return plausible ? { value, next: close + 1 } : null;
}

/**
 * @param {string} source
 * @param {number} from
 * @returns {number} the first index at or after `from` that is not whitespace
 */
function skipSpace(source, from) {
  let i = from;
  while (i < source.length && SPACE.has(source.charAt(i))) i += 1;
  return i;
}

/**
 * Parse a bracketed list of quoted literals starting at `open`, in one forward pass.
 * Returns null as soon as anything other than `'a', "b",` and whitespace appears.
 * @param {string} source
 * @param {number} open index of `[` or `(`
 * @returns {string[] | null}
 */
function parseLiteralList(source, open) {
  /** @type {string[]} */
  const members = [];
  let i = skipSpace(source, open + 1);
  while (QUOTES.has(source.charAt(i))) {
    const literal = readQuoted(source, i);
    if (!literal) return null;
    members.push(literal.value);
    i = skipSpace(source, literal.next);
    if (source.charAt(i) !== ',') break;
    i = skipSpace(source, i + 1);
  }
  return CLOSERS.has(source.charAt(i)) && members.length >= 2 ? members : null;
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__pycache__') files.push(...walk(full));
    } else if (EXTENSIONS.has(path.extname(entry.name))) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Literal lists whose members look like enum values (identifiers, not prose or paths).
 * @param {string} source
 * @returns {Array<{ members: string[], line: number }>}
 */
export function literalLists(source) {
  /** @type {Array<{ members: string[], line: number }>} */
  const lists = [];
  let line = 1;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source.charAt(i);
    if (ch === '\n') line += 1;
    if (!OPENERS.has(ch)) continue;
    const members = parseLiteralList(source, i);
    if (members?.every((m) => /^[A-Za-z][\w-]*$/.test(m))) lists.push({ members, line });
  }
  return lists;
}

/** @returns {Array<{ key: string, sites: string[] }>} */
export function duplicateSets() {
  /** @type {Map<string, Set<string>>} */
  const byKey = new Map();
  /** @type {Map<string, string[]>} */
  const sitesByKey = new Map();
  for (const dir of SCAN_DIRS) {
    for (const file of walk(path.join(ROOT, dir))) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      for (const { members, line } of literalLists(fs.readFileSync(file, 'utf8'))) {
        const key = [...new Set(members)].sort().join('|');
        if (!byKey.has(key)) byKey.set(key, new Set());
        byKey.get(key)?.add(rel);
        sitesByKey.set(key, [...(sitesByKey.get(key) ?? []), `${rel}:${line}`]);
      }
    }
  }
  return [...byKey.entries()]
    .filter(([key, files]) => files.size > 1 && key.includes('|'))
    .map(([key]) => ({ key, sites: sitesByKey.get(key) ?? [] }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

function main() {
  const dupes = duplicateSets();
  for (const { key, sites } of dupes) {
    console.log(`[${key.split('|').join(', ')}]`);
    for (const site of sites) console.log(`  ${site}`);
  }
  console.log(`${dupes.length} literal set(s) defined in more than one file`);
  if (process.argv.includes('--check') && dupes.length > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
