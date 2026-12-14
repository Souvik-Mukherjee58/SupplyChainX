#!/usr/bin/env node
/**
 * Purpose: Fail CI when markdown links, anchors, or ADR path::symbol citations do not resolve.
 *
 * Parsing is hand-rolled (indexOf scans) rather than regex so every check stays linear in file size.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.venv', 'registry']);

/** @param {string} dir @param {(p: string) => boolean} pred @returns {string[]} */
function walk(dir, pred) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : walk(full, pred);
    return pred(full) ? [full] : [];
  });
}

/**
 * Every `[text](href)` in a string, found by scanning for "](".
 * @param {string} text
 * @returns {Array<{ label: string, href: string, start: number, end: number }>}
 */
export function markdownLinks(text) {
  const links = [];
  let from = 0;
  for (;;) {
    const mid = text.indexOf('](', from);
    if (mid < 0) return links;
    const open = text.lastIndexOf('[', mid);
    const close = text.indexOf(')', mid + 2);
    const newline = text.indexOf('\n', mid);
    from = mid + 2;
    if (open < 0 || close < 0 || (newline >= 0 && newline < close)) continue;
    const label = text.slice(open + 1, mid);
    if (label.includes(']') || label.includes('\n')) continue;
    links.push({ label, href: text.slice(mid + 2, close).trim(), start: open, end: close + 1 });
  }
}

/** GitHub-style heading anchor slug. @param {string} heading */
export function slugify(heading) {
  let plain = heading.replaceAll('`', '');
  for (const link of markdownLinks(plain).reverse()) {
    plain = plain.slice(0, link.start) + link.label + plain.slice(link.end);
  }
  return plain
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-');
}

/** @param {string} line @returns {string | null} heading text without the leading hashes */
function headingText(line) {
  let level = 0;
  while (level < line.length && line[level] === '#') level += 1;
  if (level < 1 || level > 6 || line[level] !== ' ') return null;
  return line.slice(level + 1);
}

/** @param {string} file */
function headingIds(file) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const heading = headingText(line.trimEnd());
    if (heading !== null) ids.add(slugify(heading));
  }
  return ids;
}

/** @param {string} fromFile @param {string} href */
function resolveHref(fromFile, href) {
  const hashIndex = href.indexOf('#');
  const filePart = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const hash = hashIndex >= 0 ? href.slice(hashIndex + 1) : '';
  return { target: filePart ? path.resolve(path.dirname(fromFile), filePart) : fromFile, hash };
}

const DECLARATION_PATTERNS = [
  /export\s+(?:async\s+)?function\s+(\w+)/g,
  /(?:^|\n)(?:async\s+)?function\s+(\w+)/g,
  /(?:^|\n)(?:export\s+)?class\s+(\w+)/g,
  /export\s+(?:const|let|var)\s+(\w+)/g,
  /@typedef\s+\{[^}\n]*\}\s+(\w+)/g,
  /(?:^|\n)(?:async\s+)?def\s+(\w+)/g,
  /(?:^|\n)class\s+(\w+)/g,
];

/**
 * Names a citation may point at: exports, top-level functions/classes, JSDoc typedefs, Python defs/classes.
 * @param {string} file
 */
export function declaredSymbols(file) {
  const text = fs.readFileSync(file, 'utf8');
  /** @type {Set<string>} */
  const names = new Set();
  for (const re of DECLARATION_PATTERNS) {
    for (const m of text.matchAll(re)) names.add(m[1] ?? '');
  }
  for (const m of text.matchAll(/export\s+\{([^}]+)\}/g)) {
    for (const part of (m[1] ?? '').split(',')) {
      const name = part.trim().split(' as ')[0]?.trim();
      if (name) names.add(name);
    }
  }
  return names;
}

/** @param {string} file */
function testTitles(file) {
  const text = fs.readFileSync(file, 'utf8');
  /** @type {Set<string>} */
  const titles = new Set();
  for (const m of text.matchAll(/(?:it|test|describe)\(\s*(['"`])([\s\S]*?)\1/g)) {
    titles.add(m[2] ?? '');
  }
  for (const m of text.matchAll(/def\s+(test_\w+)/g)) titles.add(m[1] ?? '');
  return titles;
}

/** Inline code spans: the odd segments between single backticks. @param {string} text */
function inlineCodeSpans(text) {
  return text.split('`').filter((_, index) => index % 2 === 1);
}

/** @param {string} file @param {string} text @returns {string[]} */
function checkLinks(file, text) {
  const rel = path.relative(ROOT, file);
  /** @type {string[]} */
  const errors = [];
  if (text.includes('file:///')) {
    errors.push(`${rel}: contains file:/// link (use a repo-relative markdown link)`);
  }
  for (const { href } of markdownLinks(text)) {
    if (/^(https?:|mailto:)/i.test(href)) continue;
    if (href.startsWith('file:')) {
      errors.push(`${rel}: illegal file: URL ${href}`);
      continue;
    }
    const { target, hash } = resolveHref(file, href);
    if (!fs.existsSync(target)) {
      errors.push(`${rel}: broken link ${href}`);
    } else if (hash && target.endsWith('.md') && !headingIds(target).has(hash.toLowerCase())) {
      errors.push(`${rel}: missing heading #${hash} in ${path.relative(ROOT, target)}`);
    }
  }
  return errors;
}

/** @param {string} cite `path::symbol` or `path::"test title"` @returns {string | null} */
export function citationError(cite) {
  const sep = cite.indexOf('::');
  const rel = cite.slice(0, sep).replaceAll('\\', '/');
  const symbol = cite.slice(sep + 2);
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return `citation path missing ${rel}`;
  if (symbol.startsWith('"') && symbol.endsWith('"')) {
    return testTitles(abs).has(symbol.slice(1, -1)) ? null : `test title not found ${cite}`;
  }
  const paren = symbol.indexOf('(');
  const bare = paren >= 0 ? symbol.slice(0, paren) : symbol;
  return declaredSymbols(abs).has(bare) ? null : `symbol ${bare} not declared in ${rel}`;
}

/** @param {string} file @param {string} text @returns {string[]} */
function checkCitations(file, text) {
  const rel = path.relative(ROOT, file);
  return inlineCodeSpans(text)
    .filter((span) => {
      const sep = span.indexOf('::');
      const head = span.slice(0, sep);
      return sep > 0 && head.includes('.') && !head.includes(' ');
    })
    .map(citationError)
    .filter((err) => err !== null)
    .map((err) => `${rel}: ${err}`);
}

function main() {
  const mdFiles = walk(path.join(ROOT, 'docs'), (p) => p.endsWith('.md')).concat(
    ['README.md', 'CONTRIBUTING.md'].map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f))
  );
  const errors = mdFiles.flatMap((file) => {
    const text = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    return [...checkLinks(file, text), ...checkCitations(file, text)];
  });
  if (errors.length) {
    console.error(`docs:check failed (${errors.length}):`);
    for (const err of errors) console.error(` - ${err}`);
    process.exit(1);
  }
  console.log(`docs:check passed (${mdFiles.length} markdown files)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
