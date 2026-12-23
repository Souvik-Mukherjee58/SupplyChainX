import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

const WAREHOUSES = [{ _id: 'w1', code: 'WH-1', name: 'Main' }];
const SUPPLIERS = [{ _id: 's1', code: 'SUP-1', name: 'Acme Supply' }];
const PRODUCTS = [{ _id: 'p1', sku: 'SKU-1', name: 'Valve' }];

const REQUISITIONS = [
  {
    _id: 'r1',
    reqNumber: 'REQ-1',
    status: 'DRAFT',
    version: 0,
    requesterId: 'u1',
    totalAmountPaise: 100,
    warehouseId: WAREHOUSES[0],
  },
  {
    _id: 'r2',
    reqNumber: 'REQ-2',
    status: 'SUBMITTED',
    version: 1,
    requesterId: { _id: 'u2', name: 'Raj' },
    totalAmountPaise: 200,
  },
  {
    _id: 'r3',
    reqNumber: 'REQ-3',
    status: 'SUBMITTED',
    version: 1,
    requesterId: 'u1',
    totalAmountPaise: 300,
  },
  {
    _id: 'r4',
    reqNumber: 'REQ-4',
    status: 'APPROVED',
    version: 2,
    requesterId: null,
    supplierId: 's1',
    totalAmountPaise: 400,
  },
];

const PURCHASE_ORDERS = [
  {
    _id: 'po1',
    poNumber: 'PO-1',
    status: 'OPEN',
    version: 0,
    supplierId: SUPPLIERS[0],
    warehouseId: WAREHOUSES[0],
    totalAmountPaise: 5000,
    expectedDeliveryDate: '2026-02-01T00:00:00Z',
    items: [{ productId: 'p1', sku: 'SKU-1', name: 'Valve', orderedQty: 10, receivedQty: 4 }],
  },
  {
    _id: 'po2',
    poNumber: 'PO-2',
    status: 'RECEIVED',
    version: 3,
    supplierId: SUPPLIERS[0],
    warehouseId: WAREHOUSES[0],
    totalAmountPaise: 900,
    items: [],
  },
];

/** @param {Array<{ path: string, body: any }>} calls */
function baseHandlers(calls) {
  return [
    http.get(`${API}/procurement/requisitions`, () => ok(REQUISITIONS)),
    http.get(`${API}/procurement/purchase-orders`, () => ok(PURCHASE_ORDERS)),
    http.get(`${API}/warehouses`, () => ok(WAREHOUSES)),
    http.get(`${API}/suppliers`, () => ok(SUPPLIERS)),
    http.get(`${API}/products`, () => ok(PRODUCTS)),
    http.post(`${API}/procurement/*`, async ({ request }) => {
      calls.push({
        path: new URL(request.url).pathname.replace('/api/v1', ''),
        body: await request.json(),
      });
      return ok({ _id: 'x' });
    }),
  ];
}

describe('ProcurementPage — requisitions', () => {
  it('offers only the actions each status and requester allow', async () => {
    renderAppAt('/procurement', { handlers: baseHandlers([]) });
    const draftRow = (await screen.findByText('REQ-1')).closest('tr');
    expect(within(draftRow).getByRole('button', { name: 'Submit' })).toBeInTheDocument();

    const otherRow = screen.getByText('REQ-2').closest('tr');
    expect(within(otherRow).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(within(otherRow).getByText('Raj')).toBeInTheDocument();

    const ownRow = screen.getByText('REQ-3').closest('tr');
    expect(within(ownRow).getByText('Awaiting another approver')).toBeInTheDocument();
    expect(within(ownRow).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();

    const approvedRow = screen.getByText('REQ-4').closest('tr');
    expect(within(approvedRow).getByText('Auto Reorder')).toBeInTheDocument();
    expect(within(approvedRow).getByRole('button', { name: 'Convert to PO' })).toBeInTheDocument();
  });

  it('submits, approves and rejects with the row version', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/procurement', { handlers: baseHandlers(calls) });
    await userEvent.click(
      within((await screen.findByText('REQ-1')).closest('tr')).getByRole('button', {
        name: 'Submit',
      })
    );
    await userEvent.click(
      within(screen.getByText('REQ-2').closest('tr')).getByRole('button', { name: 'Approve' })
    );
    await userEvent.click(
      within(screen.getByText('REQ-2').closest('tr')).getByRole('button', { name: 'Reject' })
    );

    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls).toEqual([
      { path: '/procurement/requisitions/r1/submit', body: { version: 0 } },
      { path: '/procurement/requisitions/r2/approve', body: { version: 1 } },
      {
        path: '/procurement/requisitions/r2/reject',
        body: { version: 1, reason: 'Rejected in review' },
      },
    ]);
  });

  it('converts an approved requisition to a PO and switches to the PO tab', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/procurement', { handlers: baseHandlers(calls) });
    await userEvent.click(
      within((await screen.findByText('REQ-4')).closest('tr')).getByRole('button', {
        name: 'Convert to PO',
      })
    );
    const dialog = await screen.findByRole('dialog', { name: /Convert REQ-4 to Purchase Order/ });
    expect(within(dialog).getByLabelText('Supplier')).toHaveValue('s1');
    fireEvent.change(within(dialog).getByLabelText('Expected Delivery Date'), {
      target: { value: '2026-03-01' },
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue Purchase Order' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      path: '/procurement/requisitions/r4/convert-to-po',
      body: { version: 2, supplierId: 's1', expectedDeliveryDate: '2026-03-01T00:00:00.000Z' },
    });
    expect(await screen.findByText('PO-1')).toBeInTheDocument();
  });

  it('creates a requisition from the form', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/procurement', { handlers: baseHandlers(calls) });
    await userEvent.click(await screen.findByRole('button', { name: 'New Requisition' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: /SKU-1/ });
    await userEvent.selectOptions(within(dialog).getByLabelText('Warehouse'), 'w1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    // The cost starts blank (no hidden default); a typed cost is sent as typed.
    await userEvent.type(within(dialog).getByLabelText(/Unit Cost \(Paise/), '1000');
    await userEvent.click(within(dialog).getByLabelText('Submit immediately for approval'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Requisition' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      path: '/procurement/requisitions',
      body: {
        warehouseId: 'w1',
        supplierId: null,
        notes: '',
        submit: false,
        items: [{ productId: 'p1', quantity: 10, unitCostPaise: 1000 }],
      },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows the API message when an action is rejected', async () => {
    renderAppAt('/procurement', {
      handlers: [
        http.post(`${API}/procurement/requisitions/r1/submit`, () =>
          fail(409, 'CONFLICT', 'Requisition was modified concurrently')
        ),
        ...baseHandlers([]),
      ],
    });
    await userEvent.click(
      within((await screen.findByText('REQ-1')).closest('tr')).getByRole('button', {
        name: 'Submit',
      })
    );
    expect(await screen.findByText('Requisition was modified concurrently')).toBeInTheDocument();
  });

  it('does not offer review actions to the user who submitted the requisition', async () => {
    renderAppAt('/procurement', {
      handlers: [
        http.get(`${API}/procurement/requisitions`, () =>
          ok([
            {
              _id: 'r9',
              reqNumber: 'REQ-9',
              status: 'SUBMITTED',
              version: 2,
              requesterId: { _id: 'someone-else', name: 'Raj' },
              submittedBy: 'u1',
              totalAmountPaise: 100,
            },
          ])
        ),
        ...baseHandlers([]),
      ],
    });
    const row = (await screen.findByText('REQ-9')).closest('tr');
    expect(within(row).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(row).getByText('Awaiting another approver')).toBeInTheDocument();
  });

  it('hides every write action from read-only users', async () => {
    renderAppAt('/procurement', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: baseHandlers([]),
    });
    await screen.findByText('REQ-1');
    expect(screen.queryByRole('button', { name: 'New Requisition' })).not.toBeInTheDocument();
    for (const name of ['Submit', 'Approve', 'Reject', 'Convert to PO']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});

describe('ProcurementPage — purchase orders', () => {
  it('receives the remaining quantity by default and an edited quantity when changed', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/procurement', { handlers: baseHandlers(calls) });
    await userEvent.click(await screen.findByRole('button', { name: 'Purchase Orders' }));
    const row = (await screen.findByText('PO-1')).closest('tr');
    expect(within(row).getByText('Acme Supply')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Receive Goods' }));

    const dialog = await screen.findByRole('dialog', { name: /Receive Goods for PO-1/ });
    expect(within(dialog).getByText('Remaining: 6')).toBeInTheDocument();
    const qty = within(dialog).getByLabelText('Receive quantity for SKU-1');
    expect(qty).toHaveValue(6);
    fireEvent.change(qty, { target: { value: '2' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm Goods Receipt' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      path: '/procurement/purchase-orders/po1/receive',
      body: { version: 0, items: [{ productId: 'p1', quantityReceived: 2 }] },
    });
  });

  it('gives each line of a repeated product its own input and receives against line ids', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    const dupPo = {
      ...PURCHASE_ORDERS[0],
      _id: 'po3',
      poNumber: 'PO-3',
      items: [
        { _id: 'l1', productId: 'p1', sku: 'SKU-1', name: 'Valve', orderedQty: 5, receivedQty: 0 },
        { _id: 'l2', productId: 'p1', sku: 'SKU-1', name: 'Valve', orderedQty: 3, receivedQty: 1 },
      ],
    };
    renderAppAt('/procurement', {
      handlers: [
        http.get(`${API}/procurement/purchase-orders`, () => ok([dupPo])),
        ...baseHandlers(calls),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Purchase Orders' }));
    const row = (await screen.findByText('PO-3')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Receive Goods' }));
    const dialog = await screen.findByRole('dialog', { name: /Receive Goods for PO-3/ });

    const first = within(dialog).getByLabelText('Receive quantity for SKU-1 (line 1)');
    const second = within(dialog).getByLabelText('Receive quantity for SKU-1 (line 2)');
    expect(first).toHaveValue(5);
    expect(second).toHaveValue(2);
    fireEvent.change(first, { target: { value: '4' } });
    fireEvent.change(second, { target: { value: '1' } });
    expect(first).toHaveValue(4); // editing one line does not change the other
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm Goods Receipt' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({
      version: 0,
      items: [
        { lineId: 'l1', quantityReceived: 4 },
        { lineId: 'l2', quantityReceived: 1 },
      ],
    });
  });

  describe('receive dialog payload', () => {
    /** @param {any[]} items */
    const poWith = (items) => ({
      ...PURCHASE_ORDERS[0],
      _id: 'po7',
      poNumber: 'PO-7',
      version: 4,
      items,
    });
    const line = (/** @type {Record<string, unknown>} */ over) => ({
      productId: 'p1',
      sku: 'SKU-1',
      name: 'Valve',
      orderedQty: 10,
      receivedQty: 4,
      ...over,
    });

    /** @param {any} po */
    async function openReceive(po) {
      /** @type {Array<{ path: string, body: any }>} */
      const calls = [];
      renderAppAt('/procurement', {
        handlers: [
          http.get(`${API}/procurement/purchase-orders`, () => ok([po])),
          ...baseHandlers(calls),
        ],
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Purchase Orders' }));
      const row = (await screen.findByText(po.poNumber)).closest('tr');
      await userEvent.click(within(row).getByRole('button', { name: 'Receive Goods' }));
      const dialog = await screen.findByRole('dialog', { name: new RegExp(po.poNumber) });
      const confirm = () =>
        userEvent.click(within(dialog).getByRole('button', { name: 'Confirm Goods Receipt' }));
      return { calls, dialog, confirm };
    }

    it('an untouched line with a line id receives its displayed remaining quantity', async () => {
      const { calls, dialog, confirm } = await openReceive(poWith([line({ _id: 'l1' })]));
      expect(within(dialog).getByLabelText('Receive quantity for SKU-1')).toHaveValue(6);
      await confirm();
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.body).toEqual({
        version: 4,
        items: [{ lineId: 'l1', quantityReceived: 6 }],
      });
    });

    it('several untouched lines, including a repeated product, each send their own remaining', async () => {
      const { calls, confirm } = await openReceive(
        poWith([
          line({ _id: 'l1', orderedQty: 5, receivedQty: 0 }),
          line({ _id: 'l2', orderedQty: 3, receivedQty: 1 }),
          line({ _id: 'l3', productId: 'p2', sku: 'SKU-2', orderedQty: 8, receivedQty: 8 }),
        ])
      );
      await confirm();
      await waitFor(() => expect(calls).toHaveLength(1));
      // The fully received line (remaining 0) is left out.
      expect(calls[0]?.body.items).toEqual([
        { lineId: 'l1', quantityReceived: 5 },
        { lineId: 'l2', quantityReceived: 2 },
      ]);
    });

    it('keeps an edit, including zero, and still sends untouched lines', async () => {
      const { calls, dialog, confirm } = await openReceive(
        poWith([
          line({ _id: 'l1', orderedQty: 5, receivedQty: 0 }),
          line({ _id: 'l2', orderedQty: 3, receivedQty: 0 }),
          line({ _id: 'l3', productId: 'p2', sku: 'SKU-2', orderedQty: 4, receivedQty: 0 }),
        ])
      );
      fireEvent.change(within(dialog).getByLabelText('Receive quantity for SKU-1 (line 1)'), {
        target: { value: '2' },
      });
      fireEvent.change(within(dialog).getByLabelText('Receive quantity for SKU-1 (line 2)'), {
        target: { value: '0' },
      });
      await confirm();
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.body.items).toEqual([
        { lineId: 'l1', quantityReceived: 2 },
        { lineId: 'l3', quantityReceived: 4 },
      ]);
    });

    it('refuses more than the remaining quantity and sends nothing', async () => {
      const { calls, dialog, confirm } = await openReceive(poWith([line({ _id: 'l1' })]));
      fireEvent.change(within(dialog).getByLabelText('Receive quantity for SKU-1'), {
        target: { value: '7' },
      });
      await confirm();
      expect(await within(dialog).findByText('SKU-1: receive between 0 and 6')).toBeInTheDocument();
      expect(calls).toEqual([]);
    });

    it('refuses a receipt where every line is zero', async () => {
      const { calls, dialog, confirm } = await openReceive(poWith([line({ _id: 'l1' })]));
      fireEvent.change(within(dialog).getByLabelText('Receive quantity for SKU-1'), {
        target: { value: '0' },
      });
      await confirm();
      expect(
        await within(dialog).findByText('Enter a quantity for at least one line')
      ).toBeInTheDocument();
      expect(calls).toEqual([]);
    });

    it('a legacy line without an id is sent by product, with its remaining quantity', async () => {
      const { calls, confirm } = await openReceive(poWith([line({})]));
      await confirm();
      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.body.items).toEqual([{ productId: 'p1', quantityReceived: 6 }]);
    });
  });

  it('closes a received PO and hides Receive Goods on it', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/procurement', { handlers: baseHandlers(calls) });
    await userEvent.click(await screen.findByRole('button', { name: 'Purchase Orders' }));
    const row = (await screen.findByText('PO-2')).closest('tr');
    expect(within(row).queryByRole('button', { name: 'Receive Goods' })).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Close PO' }));

    await waitFor(() =>
      expect(calls).toEqual([
        { path: '/procurement/purchase-orders/po2/close', body: { version: 3 } },
      ])
    );
  });

  it('shows the empty state when there are no purchase orders', async () => {
    renderAppAt('/procurement', {
      handlers: [http.get(`${API}/procurement/purchase-orders`, () => ok([])), ...baseHandlers([])],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Purchase Orders' }));
    expect(await screen.findByText('No purchase orders yet')).toBeInTheDocument();
  });
});
