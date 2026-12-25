// Overnight-5 L4/G12: when the API refuses a delete (409 IN_USE: the record still holds stock or
// is referenced), the page says why instead of failing silently.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, fail, ok, renderAppAt } from './harness.jsx';

const ROWS = {
  warehouses: [
    { _id: 'w1', code: 'WH-1', name: 'Hub', location: { city: 'Pune' }, capacityUnits: 10 },
  ],
  products: [
    {
      _id: 'p1',
      sku: 'SKU-1',
      name: 'Valve',
      category: 'valves',
      unit: 'unit',
      unitCostPaise: 100,
      reorderPoint: 5,
      safetyStock: 2,
    },
  ],
  suppliers: [
    {
      _id: 's1',
      code: 'SUP-1',
      name: 'Acme',
      category: 'parts',
      contact: { name: 'Ana', email: 'a@acme.test' },
    },
  ],
};

describe('refused deletes are shown (G12)', () => {
  it.each([
    ['warehouses', 'WH-1'],
    ['products', 'SKU-1'],
    ['suppliers', 'SUP-1'],
  ])('%s: a 409 from DELETE is shown on the page', async (resource, label) => {
    renderAppAt(`/${resource}`, {
      handlers: [
        http.get(`${API}/${resource}`, () => ok(ROWS[/** @type {keyof typeof ROWS} */ (resource)])),
        http.get(`${API}/suppliers`, () => ok(ROWS.suppliers)),
        http.delete(`${API}/${resource}/:id`, () =>
          fail(409, 'IN_USE', 'Still holds stock or is referenced by an open order')
        ),
      ],
    });
    const row = /** @type {HTMLElement} */ ((await screen.findByText(label)).closest('tr'));
    await userEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Still holds stock or is referenced by an open order'
    );
  });
});
