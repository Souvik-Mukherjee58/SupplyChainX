// Purpose: J5 / audit-1 F2. A /metrics scrape during a database failure answers (with the metrics it can still render) instead of leaving an unhandled rejection that would end the API process.
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { queueRepository } from '../../../src/queues/repository.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('/metrics when the database fails (F2)', () => {
  it('still answers 200 with the process metrics, and nothing is left unhandled', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      vi.spyOn(queueRepository, 'getInfraMetricsSnapshot').mockRejectedValue(
        Object.assign(new Error('not primary'), { name: 'MongoServerSelectionError' })
      );
      const app = createApp({ config: loadConfig({ ...process.env, METRICS_TOKEN: '' }) });
      const res = await request(app).get('/metrics');
      expect(res.status).toBe(200);
      expect(res.text).toContain('supplychainx_http_requests_total');
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});
