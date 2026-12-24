// J5 / audit-1 F10: the UI sends an Idempotency-Key on every write the backend deduplicates
// (stock movement, requisition, convert-to-PO, goods receipt, shipment), and a retry of the same
// submission after a failure (the client's 15 s timeout while the server commits) reuses its key,
// so the server replays instead of recording it twice. A new submission after a success gets a
// new key.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { setAccessToken } from '../../src/api/client.js';
import { createIdempotencyKeys } from '../../src/hooks/idempotencyKeys.js';
import { useRecordMovementMutation } from '../../src/hooks/useInventoryQueries.js';
import { useProcurementMutations } from '../../src/hooks/useProcurementQueries.js';
import { useShipmentMutations } from '../../src/hooks/useShipmentQueries.js';
import { server } from '../setup.js';

const API = 'http://localhost:4000/api/v1';
/** @type {Array<{ path: string, key: string | null }>} */
let calls = [];
let failNext = 0;

beforeEach(() => {
  calls = [];
  failNext = 0;
  setAccessToken('tok');
  server.use(
    http.post(`${API}/*`, ({ request }) => {
      calls.push({
        path: new URL(request.url).pathname.replace('/api/v1', ''),
        key: request.headers.get('Idempotency-Key'),
      });
      if (failNext > 0) {
        failNext -= 1;
        return HttpResponse.json(
          { success: false, data: null, error: { code: 'INTERNAL', message: 'timeout' } },
          { status: 500 }
        );
      }
      return HttpResponse.json({ success: true, data: {}, error: null, meta: {} });
    })
  );
});

function wrapper({ children }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** @param {(body: any) => Promise<unknown>} submit @param {any} body */
async function failThenRetryThenRepeat(submit, body) {
  failNext = 1;
  await act(() => submit(body).catch(() => undefined));
  await act(() => submit(body));
  await act(() => submit(body));
  return calls.map((c) => c.key);
}

describe('Idempotency-Key on deduplicated writes (F10)', () => {
  it('a stock movement retried after a failure reuses its key; the next one gets a new key', async () => {
    const { result } = renderHook(() => useRecordMovementMutation(), { wrapper });
    const keys = await failThenRetryThenRepeat((b) => result.current.mutateAsync(b), {
      type: 'issue',
      productId: 'p1',
      warehouseId: 'w1',
      quantity: 5,
    });
    expect(keys[0]).toMatch(/^ui-mov-[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toMatch(/^ui-mov-/);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('a shipment retried after a failure reuses its key', async () => {
    const { result } = renderHook(() => useShipmentMutations({}), { wrapper });
    const keys = await failThenRetryThenRepeat((b) => result.current.createMut.mutateAsync(b), {
      purchaseOrderId: 'po1',
      carrierCode: 'SIM-EXPRESS',
    });
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('requisition create, convert-to-PO and goods receipt send a key and reuse it on retry', async () => {
    const { result } = renderHook(() => useProcurementMutations({}), { wrapper });
    const createKeys = await failThenRetryThenRepeat(
      (b) => result.current.createReqMut.mutateAsync(b),
      { warehouseId: 'w1', items: [] }
    );
    expect(createKeys[0]).toMatch(/^ui-proc-[0-9a-f-]{36}$/);
    expect(createKeys[1]).toBe(createKeys[0]);
    expect(createKeys[2]).not.toBe(createKeys[0]);
    calls = [];
    const convertKeys = await failThenRetryThenRepeat(
      (b) => result.current.reqActionMut.mutateAsync(b),
      { id: 'r1', action: 'convert-to-po', body: { version: 2 } }
    );
    expect(convertKeys[0]).toBeTruthy();
    expect(convertKeys[1]).toBe(convertKeys[0]);
    expect(convertKeys[2]).not.toBe(convertKeys[0]);
    calls = [];
    const receiveKeys = await failThenRetryThenRepeat(
      (b) => result.current.poActionMut.mutateAsync(b),
      { id: 'po1', action: 'receive', body: { version: 1, items: [] } }
    );
    expect(receiveKeys[0]).toBeTruthy();
    expect(receiveKeys[1]).toBe(receiveKeys[0]);
    expect(receiveKeys[2]).not.toBe(receiveKeys[0]);
    expect(new Set([createKeys[0], convertKeys[0], receiveKeys[0]]).size).toBe(3);
  });

  it('approving or closing sends no key: the backend does not deduplicate those', async () => {
    const { result } = renderHook(() => useProcurementMutations({}), { wrapper });
    await act(() =>
      result.current.reqActionMut.mutateAsync({ id: 'r1', action: 'approve', body: {} })
    );
    await act(() =>
      result.current.poActionMut.mutateAsync({ id: 'p1', action: 'close', body: {} })
    );
    expect(calls).toEqual([
      { path: '/procurement/requisitions/r1/approve', key: null },
      { path: '/procurement/purchase-orders/p1/close', key: null },
    ]);
  });
});

describe('createIdempotencyKeys', () => {
  it('keeps a separate key for each pending submission', () => {
    const keys = createIdempotencyKeys('t');
    const a = keys.headersFor('/x', { n: 1 })['Idempotency-Key'];
    const b = keys.headersFor('/x', { n: 2 })['Idempotency-Key'];
    const c = keys.headersFor('/y', { n: 1 })['Idempotency-Key'];
    expect(new Set([a, b, c]).size).toBe(3);
    expect(keys.headersFor('/x', { n: 1 })['Idempotency-Key']).toBe(a);
    keys.settle('/x', { n: 1 });
    expect(keys.headersFor('/x', { n: 2 })['Idempotency-Key']).toBe(b);
    expect(keys.headersFor('/x', { n: 1 })['Idempotency-Key']).not.toBe(a);
  });
});
