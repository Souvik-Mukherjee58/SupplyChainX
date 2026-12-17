// Purpose: Prove the upload path enforces size and type limits, sniffs adversarial 1 MB inputs within a linear time budget, and leaves /ready responsive under worst-case uploads.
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

  it('rejects empty, oversized, unrecognised and mismatched files with catalogued codes', async () => {
    await expect(validateAndPrepareUpload({ buffer: Buffer.alloc(0) })).rejects.toMatchObject({
      code: 'EMPTY_FILE',
    });
    await expect(
      validateAndPrepareUpload({ buffer: Buffer.alloc(2 * MB + 1, 1) })
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE', statusCode: 413 });
    await expect(validateAndPrepareUpload({ buffer: zipHeaderFlood(MB) })).rejects.toMatchObject({
      code: 'INVALID_FILE_SIGNATURE',
    });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(64).fill(0)]);
    await expect(
      validateAndPrepareUpload({ buffer: png, mimeType: 'application/pdf' })
    ).rejects.toMatchObject({ code: 'INVALID_FILE_SIGNATURE' });
  });
});

describe('HTTP upload limits and readiness under load', () => {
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

  it('a file over 2 MB is refused with 413 FILE_TOO_LARGE before it is stored', async () => {
    await createSupplier();
    const res = await upload(Buffer.alloc(2 * MB + 1, 0x25), 'application/pdf');
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe('FILE_TOO_LARGE');
  });

  it('/ready answers in under 200 ms while worst-case uploads are being processed', async () => {
    await createSupplier();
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
