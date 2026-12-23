// Purpose: Blank capacity, reorder point and safety stock follow the same rule as money (ADR-036): required fields are refused when blank, optional ones are left out so the API default applies, and an explicit 0 stays 0.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, ok, renderAppAt } from './harness.jsx';

/** @param {string} path @param {any[]} sink */
const capture = (path, sink) =>
  http.post(`${API}${path}`, async ({ request }) => {
    sink.push(await request.json());
    return ok({ _id: 'new' });
  });

describe('warehouse capacity (required)', () => {
  /** @param {string} capacity */
  async function createWarehouse(capacity) {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/warehouses', {
      handlers: [http.get(`${API}/warehouses`, () => ok([])), capture('/warehouses', posted)],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add Warehouse' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Warehouse' });
    await userEvent.type(within(dialog).getByLabelText(/Code/), 'WH-9');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'North Hub');
    await userEvent.type(within(dialog).getByLabelText('City'), 'Pune');
    await userEvent.clear(within(dialog).getByLabelText(/Capacity/));
    if (capacity) await userEvent.type(within(dialog).getByLabelText(/Capacity/), capacity);
    await userEvent.click(within(dialog).getByRole('button', { name: /Create Warehouse/i }));
    return { posted, dialog };
  }

  it('a blank capacity is refused as required and nothing is sent', async () => {
    const { posted, dialog } = await createWarehouse('');
    expect(await within(dialog).findByText('Capacity is required')).toBeInTheDocument();
    expect(posted).toEqual([]);
  });

  it('an explicit zero capacity is sent as zero', async () => {
    const { posted } = await createWarehouse('0');
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ capacityUnits: 0 });
  });
});

describe('product reorder point and safety stock (optional, API defaults)', () => {
  /** @param {{ reorderPoint: string, safetyStock: string }} values */
  async function createProduct({ reorderPoint, safetyStock }) {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/products', {
      handlers: [
        http.get(`${API}/products`, () => ok([])),
        http.get(`${API}/suppliers`, () => ok([])),
        capture('/products', posted),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add Product' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Product / SKU' });
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'SKU-9');
    await userEvent.type(within(dialog).getByLabelText('Category'), 'pumps');
    await userEvent.type(within(dialog).getByLabelText('Product Name'), 'Pump');
    await userEvent.clear(within(dialog).getByLabelText('Reorder Point'));
    if (reorderPoint)
      await userEvent.type(within(dialog).getByLabelText('Reorder Point'), reorderPoint);
    await userEvent.clear(within(dialog).getByLabelText('Safety Stock'));
    if (safetyStock)
      await userEvent.type(within(dialog).getByLabelText('Safety Stock'), safetyStock);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Product' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    return posted[0];
  }

  it('blank reorder point and safety stock are left out, so the API defaults apply', async () => {
    const body = await createProduct({ reorderPoint: '', safetyStock: '' });
    expect(body).not.toHaveProperty('reorderPoint');
    expect(body).not.toHaveProperty('safetyStock');
  });

  it('an explicit zero reorder point and safety stock are sent as zero', async () => {
    const body = await createProduct({ reorderPoint: '0', safetyStock: '0' });
    expect(body).toMatchObject({ reorderPoint: 0, safetyStock: 0 });
  });
});
