// Purpose: overnight-5 L4/G17. A tracking update can carry the shipment's version: a retried or double-clicked update with the same version is refused (409 CONFLICT) instead of advancing the shipment twice. Without a version the endpoint behaves as before.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

describe('versioned tracking updates (G17)', () => {
  it('applies an update once per version', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `g17-${crypto.randomUUID()}@shp.test`, 'G17 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = (
      await request(app)
        .post('/api/v1/shipments')
        .set(auth)
        .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' })
    ).body.data;
    const track = (/** @type {Record<string, unknown>} */ body) =>
      request(app).post(`/api/v1/shipments/${shp._id}/track`).set(auth).send(body);

    const first = await track({ action: 'advance', version: shp.version });
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('IN_TRANSIT');
    const retry = await track({ action: 'advance', version: shp.version });
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('CONFLICT');
    // Unversioned updates keep working.
    const unversioned = await track({ action: 'advance' });
    expect(unversioned.status).toBe(200);
    expect(unversioned.body.data.status).toBe('OUT_FOR_DELIVERY');
  });
});
