// Purpose: Timing budgets for uploads, run without coverage instrumentation (vitest.perf.config.js): adversarial 1 MB inputs sniff linearly within 250 ms, and /ready stays under 200 ms during worst-case uploads.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { startServer } from '../../src/server.js';
import { validateAndPrepareUpload } from '../../src/utils/fileUpload.js';

const MB = 1024 * 1024;

/** @param {number} size */
function zipHeaderFlood(size) {
  // ZIP local-file headers with empty names, back to back: file-type walks every header
  // looking for an Office/EPUB marker, so this is the most work its sniffing can be made to do.
  const header = Buffer.from([
    0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0,
  ]);
  return Buffer.alloc(size, header);
}

/** @type {Record<string, (size: number) => Buffer>} */
const ADVERSARIAL = {
  zeros: (size) => Buffer.alloc(size, 0),
  zipHeaderFlood,
  boundaryNoise: (size) => Buffer.alloc(size, '\r\n--boundary\r\n'),
  pdfThenJunk: (size) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(size - 9, '(')]),
};

/** @param {() => Promise<unknown>} fn */
async function timeMs(fn) {
  const start = process.hrtime.bigint();
  await fn().catch(() => {});
  return Number(process.hrtime.bigint() - start) / 1e6;
}

describe('upload sniffing on adversarial input', () => {
  it.each(Object.keys(ADVERSARIAL))(
    '%s: 1 MB is sniffed within budget and linearly',
    async (name) => {
      const make = ADVERSARIAL[name] ?? ADVERSARIAL['zeros'];
      const run = (/** @type {number} */ size) =>
        timeMs(() => validateAndPrepareUpload({ buffer: make(size), mimeType: 'application/pdf' }));
      await run(64 * 1024); // warm up
      const small = Math.min(await run(MB / 4), await run(MB / 4), await run(MB / 4));
      const large = Math.min(await run(MB), await run(MB), await run(MB));
      expect(large).toBeLessThan(250);
      // Four times the input may cost at most ~4x (plus slack for timer noise), never quadratic.
      expect(large).toBeLessThan(Math.max(small * 8, 20));
    }
  );
});

describe('readiness under worst-case uploads', () => {
  /** @type {Awaited<ReturnType<typeof startServer>>} */
  let handle;
  let base = '';
  let token = '';
  let supplierId = '';

  beforeAll(async () => {
    const config = {
      ...loadConfig({
        ...process.env,
        REDIS_URL: 'redis://127.0.0.1:1',
        ML_SERVICE_URL: 'http://127.0.0.1:1',
        API_RATE_LIMIT_IP: '10000',
        API_RATE_LIMIT_USER: '10000',
      }),
      PORT: 0,
    };
    handle = await startServer({
      config,
      logger: createLogger('silent'),
      connect: async () => {},
      disconnect: async () => {},
      onExit: () => {},
      registerSignals: false,
    });
    const address = handle.server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const reg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: 'Upload Load Org',
        name: 'Owner',
        email: `upload-load-${Date.now()}@test.dev`,
        password: 'StrongPassword123!',
      }),
    }).then((r) => r.json());
    token = reg.data.accessToken;
  }, 60000);

  afterAll(async () => {
    await handle?.shutdown('SIGTERM');
  });

  /** tests/setup.js clears collections after every test, so each test creates its supplier. */
  const createSupplier = async () => {
    const sup = await fetch(`${base}/api/v1/suppliers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        code: 'SUP-UL',
        name: 'Upload Load',
        category: 'parts',
        contact: { name: 'U', email: 'u@load.test' },
        leadTimeDays: 2,
      }),
    }).then((r) => r.json());
    supplierId = sup.data._id;
  };

  /** @param {Buffer} buffer @param {string} type */
  const upload = (buffer, type) => {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type }), 'doc.pdf');
    return fetch(`${base}/api/v1/suppliers/${supplierId}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  };

  it('/ready answers in under 200 ms while worst-case uploads are being processed', async () => {
    await createSupplier();
    // Warm up first, so the budget measures steady state and not JIT or first-connection cost.
    await (await fetch(`${base}/ready`)).arrayBuffer();
    await (await upload(zipHeaderFlood(64 * 1024), 'application/pdf')).arrayBuffer();
    const uploads = Array.from({ length: 6 }, (_, i) =>
      upload(
        i % 2 ? zipHeaderFlood(2 * MB) : (ADVERSARIAL['pdfThenJunk']?.(2 * MB) ?? Buffer.alloc(1)),
        'application/pdf'
      )
    );
    /** @type {number[]} */
    const latencies = [];
    let settled = false;
    const all = Promise.allSettled(uploads).then((r) => {
      settled = true;
      return r;
    });
    while (!settled || latencies.length < 5) {
      const start = performance.now();
      const res = await fetch(`${base}/ready`);
      await res.arrayBuffer();
      latencies.push(performance.now() - start);
      await new Promise((r) => setTimeout(r, 10));
    }
    const results = await all;
    // The uploads were really processed: sniffed PDFs are stored (201), ZIP floods refused (400).
    const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 0));
    expect(statuses).toEqual([201, 400, 201, 400, 201, 400]);
    expect(Math.max(...latencies)).toBeLessThan(200);
  }, 60000);
});
