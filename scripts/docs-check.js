#!/usr/bin/env node
/**
 * Purpose: Fail CI when markdown links, anchors, or ADR path::symbol citations do not resolve.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} dir @param {(p: string) => boolean} pred */
function walk(dir, pred) {
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'coverage', '.venv', 'registry'].includes(entry.name)) {
        continue;
      }
      out.push(...walk(full, pred));
    } else if (pred(full)) {
      out.push(full);
    }
  }
  return out;
}

/** @param {string} file */
function headingIds(file) {
  const text = fs.readFileSync(file, 'utf8');
  /** @type {Set<string>} */
  const ids = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^#{1,6}\s+(.+)$/);
    if (!m) continue;
    const raw = m[1].replace(/`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    const id = raw
      .trim()
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-');
    ids.add(id);
  }
  return ids;
}

/** @param {string} fromFile @param {string} href */
function resolveHref(fromFile, href) {
  const hashIndex = href.indexOf('#');
  const filePart = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  const hash = hashIndex >= 0 ? href.slice(hashIndex + 1) : '';
  if (!filePart) {
    return { target: fromFile, hash };
  }
  return { target: path.resolve(path.dirname(fromFile), filePart), hash };
}

/** @param {string} file */
function exportedSymbols(file) {
  if (!fs.existsSync(file)) return new Set();
  const text = fs.readFileSync(file, 'utf8');
  /** @type {Set<string>} */
  const names = new Set();
  const patterns = [
    /export\s+(?:async\s+)?function\s+(\w+)/g,
    /export\s+class\s+(\w+)/g,
    /export\s+(?:const|let|var)\s+(\w+)/g,
    /export\s+\{([^}]+)\}/g,
    /def\s+(\w+)\s*\(/g,
    /class\s+(\w+)\s*[:(]/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text))) {
      if (m[1].includes(',')) {
        for (const part of m[1].split(',')) {
          const name = part.replace(/\s+as\s+\w+/g, '').trim();
          if (name) names.add(name);
        }
      } else {
        names.add(m[1]);
      }
    }
  }
  return names;
}

/** @param {string} file */
function testTitles(file) {
  if (!fs.existsSync(file)) return new Set();
  const text = fs.readFileSync(file, 'utf8');
  /** @type {Set<string>} */
  const titles = new Set();
  const re = /(?:it|test|describe)\(\s*(['"`])([\s\S]*?)\1/g;
  let m;
  while ((m = re.exec(text))) {
    titles.add(m[2]);
  }
  const py = /def\s+(test_\w+)/g;
  while ((m = py.exec(text))) {
    titles.add(m[1]);
  }
  return titles;
}

const mdFiles = walk(path.join(ROOT, 'docs'), (p) => p.endsWith('.md')).concat(
  ['README.md', 'CONTRIBUTING.md'].map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f))
);

/** @type {string[]} */
const errors = [];

for (const file of mdFiles) {
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('file:///')) {
    errors.push(
      `${path.relative(ROOT, file)}: contains file:/// link (use a repo-relative markdown link)`
    );
  }

  const linkRe = /\[([^\]]*)\]\(([^)]+)\)/g;
  let m;
  while ((m = linkRe.exec(text))) {
    const href = m[2].trim();
    if (/^(https?:|mailto:|javascript:)/i.test(href)) continue;
    if (href.startsWith('file:')) {
      errors.push(`${path.relative(ROOT, file)}: illegal file: URL ${href}`);
      continue;
    }
    const { target, hash } = resolveHref(file, href);
    if (!fs.existsSync(target)) {
      errors.push(`${path.relative(ROOT, file)}: broken link ${href}`);
      continue;
    }
    if (hash && target.endsWith('.md')) {
      const ids = headingIds(target);
      if (!ids.has(hash.toLowerCase())) {
        errors.push(
          `${path.relative(ROOT, file)}: missing heading #${hash} in ${path.relative(ROOT, target)}`
        );
      }
    }
  }

  const citeRe = /`([^`]+?::[^`]+)`/g;
  while ((m = citeRe.exec(text))) {
    const cite = m[1];
    const sep = cite.indexOf('::');
    const rel = cite.slice(0, sep).replace(/\\/g, '/');
    const symbol = cite.slice(sep + 2);
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`${path.relative(ROOT, file)}: citation path missing ${rel}`);
      continue;
    }
    if (symbol.startsWith('"') && symbol.endsWith('"')) {
      const title = symbol.slice(1, -1);
      const titles = testTitles(abs);
      if (!titles.has(title)) {
        errors.push(`${path.relative(ROOT, file)}: test title not found ${cite}`);
      }
    } else {
      const names = exportedSymbols(abs);
      const bare = symbol.replace(/\(.*\)$/, '');
      if (!names.has(bare) && !fs.readFileSync(abs, 'utf8').includes(bare)) {
        errors.push(`${path.relative(ROOT, file)}: symbol ${bare} not found in ${rel}`);
      }
    }
  }
}

if (errors.length) {
  console.error(`docs:check failed (${errors.length}):`);
  for (const err of errors) console.error(` - ${err}`);
  process.exit(1);
}

console.log(`docs:check passed (${mdFiles.length} markdown files)`);
