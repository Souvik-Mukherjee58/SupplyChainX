// Overnight-5 L4 (audit-3 L7, L1): cancelling a purchase order or a requisition asks for
// confirmation first, and the requisition Cancel action follows the permission its endpoint
// needs (requisitions:reject).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, FULL_PERMISSIONS, ok, renderAppAt } from './harness.jsx';

const REQUISITIONS = [
  {
    _id: 'r1',
    reqNumber: 'REQ-1',
    status: 'DRAFT',
    version: 2,
    requesterId: 'u9',
    totalAmountPaise: 100,
  },
];
const PURCHASE_ORDERS = [
  {
    _id: 'po1',
    poNumber: 'PO-1',
    status: 'OPEN',
    version: 3,
    supplierId: { _id: 's1', name: 'Acme' },
    warehouseId: { _id: 'w1', code: 'WH-1' },
    totalAmountPaise: 5000,
    expectedDeliveryDate: '2026-02-01T00:00:00Z',
    items: [],
  },
];

/** @param {string[]} calls */
const handlers = (calls) => [
  http.get(`${API}/procurement/requisitions`, () => ok(REQUISITIONS)),
  http.get(`${API}/procurement/purchase-orders`, () => ok(PURCHASE_ORDERS)),
  http.get(`${API}/warehouses`, () => ok([])),
  http.get(`${API}/suppliers`, () => ok([])),
  http.get(`${API}/products`, () => ok([])),
  http.post(`${API}/procurement/*`, async ({ request }) => {
    calls.push(
      `${new URL(request.url).pathname.replace('/api/v1', '')} ${JSON.stringify(await request.json())}`
    );
    return ok({ _id: 'x' });
  }),
];

/** The owner's procurement permissions (the harness default lacks requisitions:reject). */
const REVIEWER = { ...FULL_PERMISSIONS, requisitions: ['read', 'create', 'approve', 'reject'] };

describe('procurement cancel confirmation (L7, L1)', () => {
  it('a requisition is cancelled only after confirming', async () => {
    /** @type {string[]} */
    const calls = [];
    renderAppAt('/procurement', { handlers: handlers(calls), permissions: REVIEWER });
    const row = /** @type {HTMLElement} */ ((await screen.findByText('REQ-1')).closest('tr'));
    await userEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel requisition REQ-1?' });
    expect(calls).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel requisition' }));
    await waitFor(() =>
      expect(calls).toEqual(['/procurement/requisitions/r1/cancel {"version":2}'])
    );
  });

  it('a purchase order is cancelled only after confirming; going back sends nothing', async () => {
    /** @type {string[]} */
    const calls = [];
    renderAppAt('/procurement', { handlers: handlers(calls), permissions: REVIEWER });
    await userEvent.click(await screen.findByRole('button', { name: 'Purchase Orders' }));
    const row = /** @type {HTMLElement} */ ((await screen.findByText('PO-1')).closest('tr'));
    await userEvent.click(within(row).getByRole('button', { name: 'Cancel PO' }));
    let dialog = await screen.findByRole('dialog', { name: 'Cancel purchase order PO-1?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(calls).toEqual([]);
    await userEvent.click(within(row).getByRole('button', { name: 'Cancel PO' }));
    dialog = await screen.findByRole('dialog', { name: 'Cancel purchase order PO-1?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel purchase order' }));
    await waitFor(() =>
      expect(calls).toEqual(['/procurement/purchase-orders/po1/cancel {"version":3}'])
    );
  });

  it('the requisition Cancel action needs requisitions:reject, not only approve', async () => {
    const permissions = {
      ...FULL_PERMISSIONS,
      requisitions: ['read', 'create', 'approve'],
    };
    renderAppAt('/procurement', { handlers: handlers([]), permissions });
    const row = /** @type {HTMLElement} */ ((await screen.findByText('REQ-1')).closest('tr'));
    expect(within(row).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});
