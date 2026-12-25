// Purpose: J5 / audit-1 F12. Requests that match no route do not add a new route label each: a scanner requesting random paths leaves the HTTP metrics' label sets bounded by the app's routes.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { metricsRegistry } from '../../../src/observability/metrics.js';

/** Route labels seen by the HTTP request counter. */
async function routeLabels() {
  const metric = metricsRegistry.getSingleMetric('supplychainx_http_requests_total');
  const { values } = await /** @type {any} */ (metric).get();
  return new Set(values.map((/** @type {any} */ v) => String(v.labels.route)));
}

describe('route labels of unmatched requests (F12)', () => {
  it('random unknown paths share one label and never carry the path', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const before = await routeLabels();
    const tokens = Array.from({ length: 12 }, () => randomUUID());
    for (const t of tokens.slice(0, 6)) await request(app).get(`/x/${t}`);
    for (const t of tokens.slice(6)) await request(app).get(`/api/v1/products/${t}/nothing/${t}`);
    const added = [...(await routeLabels())].filter((label) => !before.has(label));
    expect(added.filter((label) => tokens.some((t) => label.includes(t)))).toEqual([]);
    expect(added.length).toBeLessThanOrEqual(2);
  });
});
