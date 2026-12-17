#!/usr/bin/env node
/**
 * Purpose: Verify the production Compose file's guarantees: required secrets, only web published,
 * restart policies, log caps, no-new-privileges, dropped capabilities, and (with --images) that each
 * built app image runs as a non-root user and has a healthcheck.
 *
 * Usage: node scripts/ops/check-prod-compose.mjs [--images]   (needs the docker CLI; --images needs
 * the images built: docker compose -f docker-compose.prod.yml build). Exits 1 on any failure.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'docker-compose.prod.yml';
const SECRETS = {
  JWT_ACCESS_SECRET: 'check-access-secret-0123456789abcdef',
  JWT_REFRESH_SECRET: 'check-refresh-secret-0123456789abcdef',
  ML_INTERNAL_TOKEN: 'check-internal-token-0123',
  METRICS_TOKEN: 'check-metrics-token-0123',
  CORS_ORIGIN: 'https://app.example.test',
  REDIS_PASSWORD: 'check-redis-password',
};
const APP_SERVICES = ['api', 'worker', 'ml', 'web'];
/** @type {string[]} */
const failures = [];
let checks = 0;

/** @param {boolean} ok @param {string} what */
function check(ok, what) {
  checks += 1;
  if (!ok) failures.push(what);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
}

// An empty env file stops Compose from reading a developer's local .env, and the secrets are
// removed from the inherited environment, so each check sees exactly the variables it passes.
const EMPTY_ENV_FILE = path.join(os.tmpdir(), 'scx-empty.env');
fs.writeFileSync(EMPTY_ENV_FILE, '');
const BASE_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !Object.hasOwn(SECRETS, k) && k !== 'MONGO_URI')
);

/** @param {Record<string, string>} env */
function composeConfig(env) {
  const args = ['compose', '--env-file', EMPTY_ENV_FILE, '-f', FILE, 'config', '--format', 'json'];
  return spawnSync('docker', args, { cwd: ROOT, env: { ...BASE_ENV, ...env }, encoding: 'utf8' });
}

console.log('== required secrets');
for (const name of Object.keys(SECRETS)) {
  const env = { ...SECRETS };
  delete env[/** @type {keyof typeof SECRETS} */ (name)];
  const res = composeConfig(Object.fromEntries(Object.entries(env)));
  check(res.status !== 0 && /is required/.test(res.stderr), `refuses to render without ${name}`);
}

console.log('== rendered configuration');
const rendered = composeConfig(SECRETS);
if (rendered.status !== 0) {
  console.error(rendered.stderr);
  process.exit(1);
}
const services = JSON.parse(rendered.stdout).services;
for (const [name, svc] of Object.entries(services)) {
  const published = (svc.ports ?? []).length > 0;
  check(
    name === 'web' ? published : !published,
    `${name}: ${name === 'web' ? 'publishes its port' : 'publishes no port'}`
  );
  if (name === 'mongo-init') continue;
  check(svc.restart === 'unless-stopped', `${name}: restart unless-stopped`);
  check(svc.logging?.options?.['max-size'] === '10m', `${name}: log size capped`);
  check((svc.security_opt ?? []).includes('no-new-privileges:true'), `${name}: no-new-privileges`);
  if (APP_SERVICES.includes(name))
    check((svc.cap_drop ?? []).includes('ALL'), `${name}: drops all capabilities`);
}
for (const name of APP_SERVICES) {
  const env = services[name]?.environment ?? {};
  const devDefault = Object.values(env).some((v) => /dev-|local-dev/.test(String(v)));
  check(!devDefault, `${name}: no development default secrets`);
}

if (process.argv.includes('--images')) {
  console.log('== built images');
  const project = JSON.parse(rendered.stdout).name;
  for (const name of APP_SERVICES) {
    const image = services[name]?.image ?? `${project}-${name}`;
    const uid = execFileSync('docker', ['run', '--rm', '--entrypoint', 'id', image, '-u'], {
      encoding: 'utf8',
    }).trim();
    check(uid !== '0', `${name}: runs as uid ${uid}, not root`);
    const health = execFileSync(
      'docker',
      ['inspect', '--format', '{{json .Config.Healthcheck}}', image],
      {
        encoding: 'utf8',
      }
    ).trim();
    const hasHealth = health !== 'null' || Boolean(services[name]?.healthcheck);
    check(hasHealth, `${name}: has a healthcheck`);
  }
}

console.log(`== ${checks - failures.length}/${checks} checks passed`);
if (failures.length > 0) process.exit(1);
