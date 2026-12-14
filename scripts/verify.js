#!/usr/bin/env node
/**
 * Purpose: Run every pre-push gate in one place so local results match CI before anything reaches main.
 *
 * Usage: `npm run verify` (all gates) or `npm run verify -- lint typecheck` (named gates only).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENV_BIN = path.join(
  ROOT,
  'ml-service',
  '.venv',
  process.platform === 'win32' ? 'Scripts' : 'bin'
);

/** @param {string} tool ML tool name; falls back to PATH (CI installs into the runner's Python). */
function py(tool) {
  const local = path.join(VENV_BIN, process.platform === 'win32' ? `${tool}.exe` : tool);
  return fs.existsSync(local) ? `"${local}"` : tool;
}

/** @type {Array<{ name: string, cmd: string, cwd?: string }>} */
const GATES = [
  { name: 'format', cmd: 'npm run format:check' },
  { name: 'lint', cmd: 'npm run lint' },
  { name: 'typecheck', cmd: 'npm run typecheck' },
  { name: 'layer', cmd: 'npm run layer-check' },
  { name: 'cycles', cmd: 'npm run circular-check' },
  { name: 'docs', cmd: 'npm run docs:check' },
  { name: 'shared', cmd: 'npm run shared:check' },
  { name: 'purpose', cmd: 'npm run purpose:check' },
  { name: 'knip', cmd: 'npm run knip' },
  { name: 'dup', cmd: 'npm run dup' },
  { name: 'audit', cmd: 'npm run audit:prod' },
  { name: 'ruff', cmd: `${py('ruff')} check app scripts`, cwd: 'ml-service' },
  { name: 'mypy', cmd: `${py('mypy')} app`, cwd: 'ml-service' },
  { name: 'backend', cmd: 'npm --prefix backend run test:coverage' },
  { name: 'frontend', cmd: 'npm --prefix frontend run test:coverage' },
  { name: 'bundle', cmd: 'npm --prefix frontend run build && npm run bundle:check' },
  {
    name: 'ml',
    cmd: `${py('pytest')} tests -q --cov=app --cov-fail-under=95`,
    cwd: 'ml-service',
  },
];

const wanted = process.argv.slice(2);
const selected = wanted.length ? GATES.filter((g) => wanted.includes(g.name)) : GATES;

/** @type {Array<{ name: string, ok: boolean, seconds: string, tail: string }>} */
const results = [];
for (const gate of selected) {
  const started = Date.now();
  const run = spawnSync(gate.cmd, {
    cwd: path.join(ROOT, gate.cwd ?? '.'),
    shell: true,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const tail = output
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(-4)
    .join('\n    ');
  const ok = run.status === 0;
  results.push({ name: gate.name, ok, seconds: ((Date.now() - started) / 1000).toFixed(1), tail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${gate.name.padEnd(10)} ${results.at(-1)?.seconds}s`);
  if (!ok) console.log(`    ${tail}`);
}

const failed = results.filter((r) => !r.ok);
const failedNote = failed.length ? ' — failed: ' + failed.map((r) => r.name).join(', ') : '';
console.log(
  `\nverify: ${results.length - failed.length}/${results.length} gates passed${failedNote}`
);
process.exit(failed.length ? 1 : 0);
