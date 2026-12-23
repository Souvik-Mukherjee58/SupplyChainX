import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useProcurementController } from '../../src/hooks/useProcurementController.js';
import { server } from '../setup.js';

const auth = { user: { id: 'u1' }, permissions: {} };
vi.mock('../../src/context/hooks.js', () => ({ useAuth: () => auth }));

const API = 'http://localhost:4000/api/v1';
const FULL = {
  requisitions: ['read', 'create', 'approve'],
  purchase_orders: ['read', 'create', 'receive', 'close'],
};

/** @type {Array<{ path: string, body: unknown }>} */
let posts = [];
/** @type {number} */
let failStatus = 0;

beforeEach(() => {
  posts = [];
  failStatus = 0;
  auth.permissions = FULL;
  server.use(
    http.get(`${API}/suppliers`, () =>
      HttpResponse.json({ success: true, data: [{ _id: 'sDefault' }], error: null, meta: {} })
    ),
    http.get(`${API}/*`, () =>
      HttpResponse.json({ success: true, data: [], error: null, meta: {} })
    ),
    http.post(`${API}/*`, async ({ request }) => {
      posts.push({
        path: new URL(request.url).pathname.replace('/api/v1', ''),
        body: await request.json(),
      });
      return failStatus
        ? HttpResponse.json(
            { success: false, error: { code: 'CONFLICT', message: 'Stale version' } },
            { status: failStatus }
          )
        : HttpResponse.json({ success: true, data: {}, error: null, meta: {} });
    })
  );
});

function renderController() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useProcurementController(), { wrapper });
}

/** @param {any[]} columns @param {Record<string, unknown>} row */
function renderActions(columns, row) {
  const actions = columns.find((c) => c.key === 'actions');
  return render(actions.render(row));
}

describe('useProcurementController', () => {
  it('starts on requisitions, page 1, with a PO date five days out and form defaults', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'));
    const { result } = renderController();
    vi.useRealTimers();
    expect(result.current.tab).toBe('requisitions');
    expect(result.current.poExpectedDate).toBe('2026-03-06');
    expect(result.current.reqModalOpen).toBe(false);
    expect(result.current.actionError).toBe('');
    expect(result.current.form.getValues()).toMatchObject({
      quantity: 10,
      submit: true,
    });
    // No hidden default cost: a blank cost lets the API use the product's cost.
    expect(result.current.form.getValues().unitCostPaise).toBeUndefined();
  });

  it('opens convert-to-PO with the requisition supplier, else the first supplier', async () => {
    const { result } = renderController();
    await waitFor(() => expect(result.current.suppliers).toHaveLength(1));
    const withSupplier = { _id: 'r1', status: 'APPROVED', version: 2, supplierId: { _id: 's9' } };
    const view = renderActions(result.current.reqColumns, withSupplier);
    await userEvent.click(screen.getByRole('button', { name: 'Convert to PO' }));
    expect(result.current.poModalReq).toEqual(withSupplier);
    expect(result.current.poSupplierId).toBe('s9');
    view.unmount();

    renderActions(result.current.reqColumns, {
      _id: 'r2',
      status: 'APPROVED',
      version: 1,
      supplierId: null,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Convert to PO' }));
    expect(result.current.poSupplierId).toBe('sDefault');
  });

  it('pre-fills receive quantities with the remaining amount per item', async () => {
    const { result } = renderController();
    const po = {
      _id: 'po1',
      status: 'OPEN',
      version: 0,
      items: [
        { productId: 'p1', orderedQty: 10, receivedQty: 4 },
        { productId: 'p2', orderedQty: 3, receivedQty: 0 },
      ],
    };
    renderActions(result.current.poColumns, po);
    await userEvent.click(screen.getByRole('button', { name: 'Receive Goods' }));
    expect(result.current.receivePo).toEqual(po);
    expect(result.current.receiveQty).toEqual({ p1: 6, p2: 3 });
  });

  it('closes a PO and clears errors and the receive dialog on success', async () => {
    const { result } = renderController();
    act(() => {
      result.current.setActionError('old');
      result.current.setReceivePo(/** @type {any} */ ({ _id: 'x', items: [] }));
    });
    renderActions(result.current.poColumns, {
      _id: 'po2',
      status: 'RECEIVED',
      version: 5,
      items: [],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Close PO' }));
    await waitFor(() =>
      expect(posts).toEqual([
        { path: '/procurement/purchase-orders/po2/close', body: { version: 5 } },
      ])
    );
    await waitFor(() => expect(result.current.actionError).toBe(''));
    expect(result.current.receivePo).toBeNull();
  });

  it('runs a requisition action and closes the PO dialog on success, or shows the error', async () => {
    const { result } = renderController();
    act(() => result.current.setPoModalReq(/** @type {any} */ ({ _id: 'r5' })));
    const view = renderActions(result.current.reqColumns, {
      _id: 'r5',
      status: 'DRAFT',
      version: 0,
      requesterId: 'u1',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ path: '/procurement/requisitions/r5/submit', body: { version: 0 } });
    await waitFor(() => expect(result.current.poModalReq).toBeNull());
    view.unmount();

    failStatus = 409;
    renderActions(result.current.reqColumns, {
      _id: 'r6',
      status: 'DRAFT',
      version: 3,
      requesterId: 'u1',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(result.current.actionError).toBe('Stale version'));
  });

  it('creating a requisition resets the form and closes the dialog', async () => {
    const { result } = renderController();
    act(() => {
      result.current.setReqModalOpen(true);
      result.current.form.setValue('quantity', 99);
    });
    await act(() => result.current.muts.createReqMut.mutateAsync({ items: [] }));
    expect(result.current.reqModalOpen).toBe(false);
    expect(result.current.form.getValues('quantity')).toBe(10);
  });

  it('hides every action without permissions', () => {
    auth.permissions = {};
    const { result } = renderController();
    const { container } = renderActions(result.current.reqColumns, {
      _id: 'r',
      status: 'DRAFT',
      version: 0,
    });
    expect(container.querySelectorAll('button')).toHaveLength(0);
    const po = renderActions(result.current.poColumns, {
      _id: 'p',
      status: 'OPEN',
      version: 0,
      items: [],
    });
    expect(po.container.querySelectorAll('button')).toHaveLength(0);
  });
});
