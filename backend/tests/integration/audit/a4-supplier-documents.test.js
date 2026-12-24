// Purpose: Audit A4. A supplier document's storage key is set only by the upload endpoint: a key sent by a client is ignored, a PATCH cannot replace uploaded documents, and a download reads only from the caller's own org folder, so another org's file cannot be fetched even by pointing a document at its key.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { Supplier } from '../../../src/modules/suppliers/model.js';

const uploadDir = path.join(os.tmpdir(), `scx-a4-${crypto.randomUUID()}`);
const PDF = Buffer.from('%PDF-1.4\n% audit a4\n');

afterAll(async () => {
  await fs.rm(uploadDir, { recursive: true, force: true });
});

/** @param {import('express').Express} app */
async function orgWithSupplier(app) {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `A4 ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `a4-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set(auth)
    .send({
      code: `S${crypto.randomUUID().slice(0, 6)}`,
      name: 'Supplier',
      category: 'parts',
      contact: { name: 'C', email: `c-${crypto.randomUUID()}@s.test` },
    });
  return { orgId: reg.body.data.user.orgId, auth, supplierId: sup.body.data._id };
}

describe('supplier documents (A4)', () => {
  it('a storage key sent by a client is ignored', async () => {
    const app = createApp({ config: loadConfig({ ...process.env, UPLOAD_DIR: uploadDir }) });
    const a = await orgWithSupplier(app);
    const res = await request(app)
      .post('/api/v1/suppliers')
      .set(a.auth)
      .send({
        code: 'SKEY1',
        name: 'Keyed',
        category: 'parts',
        contact: { name: 'C', email: 'k@s.test' },
        documents: [{ name: 'x', docType: 'cert', storageKey: 'otherorg/secret.pdf' }],
      });
    expect(res.status).toBe(201);
    expect(res.body.data.documents[0].storageKey ?? '').toBe('');
  });

  it('a PATCH does not replace uploaded documents', async () => {
    const app = createApp({ config: loadConfig({ ...process.env, UPLOAD_DIR: uploadDir }) });
    const a = await orgWithSupplier(app);
    const up = await request(app)
      .post(`/api/v1/suppliers/${a.supplierId}/documents`)
      .set(a.auth)
      .field('docType', 'cert')
      .attach('file', PDF, { filename: 'cert.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    await request(app)
      .patch(`/api/v1/suppliers/${a.supplierId}`)
      .set(a.auth)
      .send({ documents: [] });
    const after = await Supplier.findById(a.supplierId).lean();
    expect(after?.documents).toHaveLength(1);
  });

  it('a download reads only the caller’s own org folder', async () => {
    const app = createApp({ config: loadConfig({ ...process.env, UPLOAD_DIR: uploadDir }) });
    const a = await orgWithSupplier(app);
    const b = await orgWithSupplier(app);
    const upB = await request(app)
      .post(`/api/v1/suppliers/${b.supplierId}/documents`)
      .set(b.auth)
      .field('docType', 'cert')
      .attach('file', PDF, { filename: 'b.pdf', contentType: 'application/pdf' });
    expect(upB.status).toBe(201);
    const bKey = (await Supplier.findById(b.supplierId).lean())?.documents?.[0]?.storageKey;
    expect(String(bKey)).toMatch(new RegExp(`^${b.orgId}/`));
    // However org A's document row came to hold org B's key, A cannot read B's file.
    await Supplier.updateOne(
      { _id: a.supplierId },
      { $push: { documents: { name: 'stolen', docType: 'cert', storageKey: bKey } } }
    );
    const docId = (await Supplier.findById(a.supplierId).lean())?.documents?.[0]?._id;
    const res = await request(app)
      .get(`/api/v1/suppliers/${a.supplierId}/documents/${docId}`)
      .set(a.auth);
    expect(res.status).not.toBe(200);
    expect([400, 404]).toContain(res.status);
  });
});
