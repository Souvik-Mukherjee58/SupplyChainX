// Purpose: A blank money field means "not provided", never zero: optional costs are left out of the request so the API applies its fallback, required costs are refused, and an explicit 0 stays 0.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, ok, renderAppAt } from './harness.jsx';

const PRODUCTS = [
  { _id: 'p1', sku: 'SKU-1', name: 'Valve', unitCostPaise: 2500, reorderPoint: 5, safetyStock: 2 },
];
const WAREHOUSES = [{ _id: 'w1', code: 'WH-1', name: 'Hub', location: { city: 'Pune' } }];
const SUPPLIERS = [{ _id: 's1', code: 'SUP-1', name: 'Acme' }];

/** @param {string} path @param {any[]} sink */
const capture = (path, sink) =>
  http.post(`${API}${path}`, async ({ request }) => {
    sink.push(await request.json());
    return ok({ _id: 'new', movement: { _id: 'm1' } });
  });

const masterData = () => [
  http.get(`${API}/products`, () => ok(PRODUCTS)),
  http.get(`${API}/warehouses`, () => ok(WAREHOUSES)),
  http.get(`${API}/suppliers`, () => ok(SUPPLIERS)),
  http.get(`${API}/inventory/balances`, () => ok([])),
  http.get(`${API}/inventory/movements`, () => ok([])),
  http.get(`${API}/procurement/requisitions`, () => ok([])),
  http.get(`${API}/procurement/purchase-orders`, () => ok([])),
];

describe('stock movement unit cost', () => {
  /** @param {string} type @param {(dialog: HTMLElement) => Promise<void>} fillCost */
  async function submitMovement(type, fillCost) {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/inventory', {
      handlers: [capture('/inventory/movements', posted), ...masterData()],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Record Movement' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'SKU-1 — Valve' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/Movement Type/i), type);
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Warehouse'), 'w1');
    if (type === 'adjustment') {
      await userEvent.clear(within(dialog).getByLabelText(/Quantity Delta/i));
      await userEvent.type(within(dialog).getByLabelText(/Quantity Delta/i), '4');
    } else {
      await userEvent.clear(within(dialog).getByLabelText('Quantity (Integer)'));
      await userEvent.type(within(dialog).getByLabelText('Quantity (Integer)'), '7');
    }
    await fillCost(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit Movement' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    return posted[0];
  }

  const costInput = (/** @type {HTMLElement} */ dialog) =>
    within(dialog).getByLabelText(/Unit Cost \(Paise/);

  it('a receipt with the cost left blank sends no cost, so the product cost applies', async () => {
    const body = await submitMovement('receipt', async () => {});
    expect(body).toMatchObject({ type: 'receipt', quantity: 7 });
    expect(body).not.toHaveProperty('unitCostPaise');
  });

  it('a cost typed and then cleared is also left out', async () => {
    const body = await submitMovement('receipt', async (dialog) => {
      await userEvent.type(costInput(dialog), '300');
      await userEvent.clear(costInput(dialog));
    });
    expect(body).not.toHaveProperty('unitCostPaise');
  });

  it('an explicit zero cost is sent as zero', async () => {
    const body = await submitMovement('receipt', async (dialog) => {
      await userEvent.type(costInput(dialog), '0');
    });
    expect(body).toMatchObject({ unitCostPaise: 0 });
  });

  it('an adjustment with the cost left blank sends no cost', async () => {
    const body = await submitMovement('adjustment', async () => {});
    expect(body).toMatchObject({ type: 'adjustment', quantityDelta: 4 });
    expect(body).not.toHaveProperty('unitCostPaise');
  });
});

describe('requisition unit cost', () => {
  /** @param {(dialog: HTMLElement) => Promise<void>} fillCost */
  async function submitRequisition(fillCost) {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/procurement', {
      handlers: [capture('/procurement/requisitions', posted), ...masterData()],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New Requisition' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Requisition' });
    await within(dialog).findByRole('option', { name: 'SKU-1 — Valve' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Warehouse'), 'w1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Product'), 'p1');
    await fillCost(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Requisition' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    return { body: posted[0], dialog };
  }

  it('an untouched cost is left out, so the product cost applies (no hidden default)', async () => {
    const { body } = await submitRequisition(async (dialog) => {
      expect(within(dialog).getByLabelText(/Unit Cost \(Paise/)).toHaveValue(null);
      expect(
        within(dialog).getByText("Leave blank to use the product's cost (₹25.00)")
      ).toBeInTheDocument();
    });
    expect(body.items).toEqual([{ productId: 'p1', quantity: 10 }]);
  });

  it('a typed cost, and an explicit zero, are sent as typed', async () => {
    const typed = await submitRequisition(async (dialog) => {
      await userEvent.type(within(dialog).getByLabelText(/Unit Cost \(Paise/), '2600');
    });
    expect(typed.body.items[0]).toMatchObject({ unitCostPaise: 2600 });
  });

  it('an explicit zero cost is sent as zero', async () => {
    const zero = await submitRequisition(async (dialog) => {
      await userEvent.type(within(dialog).getByLabelText(/Unit Cost \(Paise/), '0');
    });
    expect(zero.body.items[0]).toMatchObject({ unitCostPaise: 0 });
  });
});

describe('product unit cost', () => {
  /** @param {string} cost */
  async function createProduct(cost) {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/products', { handlers: [capture('/products', posted), ...masterData()] });
    await userEvent.click(await screen.findByRole('button', { name: 'Add Product' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Product / SKU' });
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'SKU-9');
    await userEvent.type(within(dialog).getByLabelText('Category'), 'pumps');
    await userEvent.type(within(dialog).getByLabelText('Product Name'), 'Pump');
    await userEvent.clear(within(dialog).getByLabelText(/Unit Cost \(Paise\)/));
    if (cost) await userEvent.type(within(dialog).getByLabelText(/Unit Cost \(Paise\)/), cost);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Product' }));
    return { posted, dialog };
  }

  it('a blank cost is refused as required and nothing is sent', async () => {
    const { posted, dialog } = await createProduct('');
    expect(await within(dialog).findByText('Unit cost is required')).toBeInTheDocument();
    expect(posted).toEqual([]);
  });

  it('an explicit zero cost is accepted and sent', async () => {
    const { posted } = await createProduct('0');
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ unitCostPaise: 0 });
  });
});
