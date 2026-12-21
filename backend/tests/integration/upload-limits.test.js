// Purpose: Prove the upload path enforces size and type limits with catalogued codes; timing budgets live in tests/perf/upload-latency.test.js.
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

describe('upload validation', () => {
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
});
