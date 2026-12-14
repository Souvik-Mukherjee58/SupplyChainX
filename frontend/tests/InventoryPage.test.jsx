import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

const PRODUCTS = [{ _id: 'p1', sku: 'SKU-1', name: 'Valve', reorderPoint: 5 }];
const WAREHOUSES = [
  { _id: 'w1', code: 'WH-1', name: 'Main' },
  { _id: 'w2', code: 'WH-2', name: 'Spare' },
];
const BALANCES = [
  {
    _id: 'b1',
    product: PRODUCTS[0],
    warehouse: WAREHOUSES[0],
    quantity: 3,
    avgCostPaise: 1000,
    totalValuePaise: 3000,
    isLowStock: true,
  },
  {
    _id: 'b2',
    product: { ...PRODUCTS[0], sku: 'SKU-2', name: 'Pump' },
    warehouse: WAREHOUSES[1],
    quantity: 50,
    avgCostPaise: 500,
    totalValuePaise: 25000,
    isLowStock: false,
  },
];

function masterData() {
  return [
    http.get(`${API}/products`, () => ok(PRODUCTS)),
    http.get(`${API}/warehouses`, () => ok(WAREHOUSES)),
  ];
}

describe('InventoryPage', () => {
  it('renders balances with valuation and low-stock badges', async () => {
    renderAppAt('/inventory', {
      handlers: [http.get(`${API}/inventory/balances`, () => ok(BALANCES)), ...masterData()],
    });
    expect(await screen.findByText('SKU-1')).toBeInTheDocument();
    expect(screen.getByText('Pump')).toBeInTheDocument();
    expect(screen.getByText('Low (<= 5)')).toBeInTheDocument();
    expect(screen.getByText('Healthy')).toBeInTheDocument();
  });

  it('requests only low-stock balances when the filter is ticked', async () => {
    /** @type {string[]} */
    const seen = [];
    renderAppAt('/inventory', {
      handlers: [
        http.get(`${API}/inventory/balances`, ({ request }) => {
          seen.push(new URL(request.url).search);
          return ok(BALANCES);
        }),
        ...masterData(),
      ],
    });
    await screen.findByText('SKU-1');
    await userEvent.click(screen.getByLabelText('Low-stock only'));
    await waitFor(() => expect(seen.some((q) => q.includes('lowStockOnly=true'))).toBe(true));
  });

  it('shows the movement history tab', async () => {
    renderAppAt('/inventory', {
      handlers: [
        http.get(`${API}/inventory/movements`, () =>
          ok([
            {
              _id: 'm1',
              createdAt: '2026-01-02T03:04:05Z',
              type: 'receipt',
              productId: { sku: 'SKU-1' },
              warehouseId: { code: 'WH-1' },
              quantityDelta: 4,
              totalCostPaise: 4000,
              balanceAfter: 4,
              referenceType: 'manual',
            },
          ])
        ),
        ...masterData(),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Movement History' }));
    expect(await screen.findByText('manual')).toBeInTheDocument();
    expect(screen.getByText('WH-1')).toBeInTheDocument();
  });

  it('records a receipt with the typed payload and closes the dialog', async () => {
    /** @type {unknown[]} */
    const posted = [];
    renderAppAt('/inventory', {
      handlers: [
        http.post(`${API}/inventory/movements`, async ({ request }) => {
          posted.push(await request.json());
          return ok({ movement: { _id: 'm9' } });
        }),
        ...masterData(),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Record Movement' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'SKU-1 — Valve' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Warehouse'), 'w1');
    await userEvent.clear(within(dialog).getByLabelText('Quantity (Integer)'));
    await userEvent.type(within(dialog).getByLabelText('Quantity (Integer)'), '7');
    await userEvent.type(within(dialog).getByLabelText('Unit Cost (Paise, optional)'), '250');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit Movement' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      type: 'receipt',
      productId: 'p1',
      warehouseId: 'w1',
      quantity: 7,
      unitCostPaise: 250,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('records a transfer with a destination warehouse', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/inventory', {
      handlers: [
        http.post(`${API}/inventory/movements`, async ({ request }) => {
          posted.push(await request.json());
          return ok({});
        }),
        ...masterData(),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Record Movement' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'SKU-1 — Valve' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Movement Type'), 'transfer');
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Source Warehouse'), 'w1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Destination Warehouse'), 'w2');
    expect(within(dialog).queryByLabelText('Unit Cost (Paise, optional)')).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit Movement' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      type: 'transfer',
      warehouseId: 'w1',
      destinationWarehouseId: 'w2',
      quantity: 10,
    });
    expect(posted[0]).not.toHaveProperty('unitCostPaise');
  });

  it('records an adjustment as a signed quantity delta', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/inventory', {
      handlers: [
        http.post(`${API}/inventory/movements`, async ({ request }) => {
          posted.push(await request.json());
          return ok({});
        }),
        ...masterData(),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Record Movement' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'SKU-1 — Valve' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Movement Type'), 'adjustment');
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Warehouse'), 'w1');
    // userEvent cannot type a leading '-' into a jsdom number input; set the value directly.
    fireEvent.change(
      within(dialog).getByLabelText('Quantity Delta (positive or negative integer)'),
      {
        target: { value: '-2' },
      }
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit Movement' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ type: 'adjustment', quantityDelta: -2 });
    expect(posted[0]).not.toHaveProperty('quantity');
  });

  it('keeps the dialog open and shows the server error when posting fails', async () => {
    renderAppAt('/inventory', {
      handlers: [
        http.post(`${API}/inventory/movements`, () =>
          fail(400, 'INSUFFICIENT_STOCK', 'Insufficient stock for issue')
        ),
        ...masterData(),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Record Movement' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'SKU-1 — Valve' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Movement Type'), 'issue');
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Warehouse'), 'w1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit Movement' }));
    expect(await within(dialog).findByText('Insufficient stock for issue')).toBeInTheDocument();
  });

  it('shows the error state with retry when balances fail to load', async () => {
    renderAppAt('/inventory', {
      handlers: [
        http.get(`${API}/inventory/balances`, () => fail(500, 'INTERNAL_ERROR', 'Balances down')),
      ],
    });
    expect(await screen.findByText('Balances down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('hides Record Movement from users without inventory:move', async () => {
    renderAppAt('/inventory', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/inventory/balances`, () => ok(BALANCES))],
    });
    expect(await screen.findByText('SKU-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record Movement' })).not.toBeInTheDocument();
  });
});
