// Purpose: Free-text search is matched literally: regex metacharacters, catastrophic patterns and NUL bytes never reach Mongo as a pattern or produce a 500.
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;

beforeAll(async () => {
  app = createApp({
    config: loadConfig(process.env),
    apiRateLimitPerIp: 5000,
    apiRateLimitPerUser: 5000,
  });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Search Org',
      name: 'Owner',
      email: `search-${Date.now()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
});

/** tests/setup.js clears collections after every test, so data is seeded where it is used. */
async function seedNamesWithMetacharacters() {
  await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({ sku: 'BOLT-M8', name: 'Bolt (M8) [zinc]', category: 'parts', unitCostPaise: 10 });
  await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({ sku: 'NUT-M8', name: 'Nut', category: 'parts', unitCostPaise: 5 });
  await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-S',
      name: 'Hub (North)',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 1,
    });
  await request(app)
    .post('/api/v1/suppliers')
    .set(auth)
    .send({
      code: 'SUP-S',
      name: 'Acme [Parts]',
      category: 'parts',
      contact: { name: 'A', email: 'a@acme.test' },
      leadTimeDays: 1,
    });
}

const LISTS = ['/api/v1/products', '/api/v1/warehouses', '/api/v1/suppliers'];

describe.each(LISTS)('%s search', (list) => {
  it.each(['(', '[', '\\', '[]', '(a+)+$', '(.*a){25}', '.*', '$where', '\u{1F600}'])(
    'treats %j as literal text, never a pattern',
    async (term) => {
      const res = await request(app).get(list).query({ search: term }).set(auth);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
    }
  );

  it('rejects a NUL byte and an over-long term with a 400', async () => {
    const nul = await request(app).get(`${list}?search=%00`).set(auth);
    expect(nul.status).toBe(400);
    expect(nul.body.error.code).toBe('VALIDATION_ERROR');
    const long = await request(app)
      .get(list)
      .query({ search: 'a'.repeat(201) })
      .set(auth);
    expect(long.status).toBe(400);
  });
});

describe('literal matching', () => {
  it('finds names containing regex metacharacters and nothing for a wildcard', async () => {
    await seedNamesWithMetacharacters();
    const paren = await request(app).get('/api/v1/products').query({ search: '(M8)' }).set(auth);
    expect(paren.body.data.map((/** @type {any} */ p) => p.sku)).toEqual(['BOLT-M8']);
    const bracket = await request(app)
      .get('/api/v1/suppliers')
      .query({ search: '[Parts]' })
      .set(auth);
    expect(bracket.body.data.map((/** @type {any} */ s) => s.code)).toEqual(['SUP-S']);
    const wildcard = await request(app).get('/api/v1/products').query({ search: '.*' }).set(auth);
    expect(wildcard.body.data).toEqual([]);
    const caseless = await request(app)
      .get('/api/v1/warehouses')
      .query({ search: 'hub (north' })
      .set(auth);
    expect(caseless.body.data).toHaveLength(1);
  });
});
