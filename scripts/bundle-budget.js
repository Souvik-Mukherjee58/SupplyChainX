#!/usr/bin/env node
/**
 * Purpose: Fail CI when the first-load JavaScript of the built frontend grows past its committed budget.
 *
 * First load = every script index.html loads eagerly (module entry + modulepreload links).
 * Usage: `npm --prefix frontend run build && npm run bundle:check` (`-- --measure` prints sizes only).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'frontend', 'dist');
const BUDGET_FILE = path.join(ROOT, 'frontend', 'bundle-budget.json');

/** @returns {string[]} dist-relative paths of eagerly loaded scripts */
export function firstLoadScripts(html) {
  const refs = new Set();
  for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+\.js)"/g)) refs.add(m[1] ?? '');
  for (const m of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+\.js)"/g)) {
    refs.add(m[1] ?? '');
  }
  return [...refs].filter(Boolean).map((ref) => ref.replace(/^\//, ''));
}

/** @returns {{ files: string[], rawBytes: number, gzipBytes: number }} */
export function measure() {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const files = firstLoadScripts(html);
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const buf = fs.readFileSync(path.join(DIST, file));
    rawBytes += buf.length;
    gzipBytes += zlib.gzipSync(buf, { level: 9 }).length;
  }
  return { files, rawBytes, gzipBytes };
}

function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('bundle:check needs a build first: npm --prefix frontend run build');
    process.exit(1);
  }
  const result = measure();
  const summary = `first-load JS: ${result.rawBytes} B raw, ${result.gzipBytes} B gzip (${result.files.join(', ')})`;
  if (process.argv.includes('--measure')) {
    console.log(summary);
    return;
  }
  const budget = JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8'));
  const over = [
    result.rawBytes > budget.firstLoadJsRawBytes
      ? `raw ${result.rawBytes} > ${budget.firstLoadJsRawBytes}`
      : '',
    result.gzipBytes > budget.firstLoadJsGzipBytes
      ? `gzip ${result.gzipBytes} > ${budget.firstLoadJsGzipBytes}`
      : '',
  ].filter(Boolean);
  if (over.length) {
    console.error(`bundle:check failed — ${over.join('; ')}\n${summary}`);
    process.exit(1);
  }
  console.log(`bundle:check passed — ${summary}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
