// Purpose: Form modals show every field error and the API error; list pages keep their fallbacks for sparse rows and empty payloads.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, fail, ok, renderAppAt } from './harness.jsx';

/** @param {string} id */
const field = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));

describe('warehouse form', () => {
  it('shows each field error, then the API error, and keeps the dialog open', async () => {
    const user = userEvent.setup();
    renderAppAt('/warehouses', {
      handlers: [http.post(`${API}/warehouses`, () => fail(409, 'CONFLICT', 'Code already used'))],
    });
    await user.click(await screen.findByRole('button', { name: 'Add Warehouse' }));
    await user.clear(field('wh-cap'));
    await user.type(field('wh-cap'), '1.5');
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /create|save|add/i }));
    expect(await within(dialog).findByText('City is required')).toBeInTheDocument();
    expect(within(dialog).getByText('Must be an integer')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/expected string to have >=2 characters/)).toHaveLength(2);

    await user.type(field('wh-code'), 'WH-9');
    await user.type(field('wh-name'), 'North Hub');
    await user.type(field('wh-city'), 'Pune');
    await user.clear(field('wh-cap'));
    await user.type(field('wh-cap'), '500');
    await user.click(within(dialog).getByRole('button', { name: /create|save|add/i }));
    expect(await within(dialog).findByText('Code already used')).toBeInTheDocument();
  });
});

describe('product form', () => {
  it('shows each field error, then the API error', async () => {
    const user = userEvent.setup();
    renderAppAt('/products', {
      handlers: [http.post(`${API}/products`, () => fail(409, 'CONFLICT', 'SKU already used'))],
    });
    await user.click(await screen.findByRole('button', { name: 'Add Product' }));
    await user.clear(field('prod-cost'));
    await user.type(field('prod-cost'), '2.5');
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /create|save|add/i }));
    expect(await within(dialog).findByText('Must be integer paise')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/expected string to have >=2 characters/)).toHaveLength(3);

    await user.type(field('prod-sku'), 'SKU-9');
    await user.type(field('prod-name'), 'Bolt');
    await user.type(field('prod-cat'), 'parts');
    await user.clear(field('prod-cost'));
    await user.type(field('prod-cost'), '250');
    await user.click(within(dialog).getByRole('button', { name: /create|save|add/i }));
    expect(await within(dialog).findByText('SKU already used')).toBeInTheDocument();
  });
});

describe('suppliers with sparse rows', () => {
  it('renders missing contact and documents, and ignores an empty file selection', async () => {
    let uploads = 0;
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, () =>
          ok([
            {
              _id: 's1',
              code: 'SUP-1',
              name: 'Sparse Co',
              category: 'parts',
              leadTimeDays: 3,
              totalDeliveries: 0,
              onTimeDeliveries: 0,
            },
          ])
        ),
        http.post(`${API}/suppliers/s1/documents`, () => {
          uploads += 1;
          return ok({});
        }),
      ],
    });
    const name = await screen.findByText('Sparse Co');
    const row = /** @type {HTMLElement} */ (name.closest('tr'));
    expect(within(row).getByText('()')).toBeInTheDocument();
    expect(within(row).getByText('0 doc(s)')).toBeInTheDocument();
    expect(within(row).getByText('No deliveries')).toBeInTheDocument();
    const input = /** @type {HTMLInputElement} */ (row.querySelector('input[type="file"]'));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(uploads).toBe(0);
  });

  it('a supplier document without a type is sent as a certification', async () => {
    const user = userEvent.setup();
    /** @type {any} */
    let body = null;
    renderAppAt('/suppliers', {
      handlers: [
        http.post(`${API}/suppliers`, async ({ request }) => {
          body = await request.json();
          return ok({ _id: 'new' });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Add Supplier' }));
    const dialog = screen.getByRole('dialog');
    const byName = (/** @type {string} */ n) =>
      /** @type {HTMLInputElement} */ (dialog.querySelector(`[name="${n}"]`));
    await user.type(byName('code'), 'SUP-9');
    await user.type(byName('name'), 'Docs Ltd');
    await user.type(byName('category'), 'parts');
    await user.type(byName('contactName'), 'Asha');
    await user.type(byName('contactEmail'), 'asha@docs.test');
    await user.type(byName('docName'), 'ISO.pdf');
    await user.click(within(dialog).getByRole('button', { name: /create|save|add/i }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body.documents).toHaveLength(1);
    expect(body.documents[0].name).toBe('ISO.pdf');
    expect(body.documents[0].sizeBytes).toBe(0);
    expect(body.documents[0].docType).toBe('certification');
  });
});

describe('dead letters', () => {
  it('a record without a status is shown as PENDING in its row', async () => {
    renderAppAt('/dlq', {
      handlers: [
        http.get(`${API}/dlq`, () =>
          ok([
            {
              _id: 'd1',
              queueName: 'workflows',
              jobName: 'reorder.sparse',
              attemptsMade: 3,
              errorMessage: 'boom',
              failedAt: '2026-03-01T00:00:00.000Z',
            },
          ])
        ),
      ],
    });
    const job = await screen.findByText('reorder.sparse', { exact: false });
    const row = /** @type {HTMLElement} */ (job.closest('tr'));
    expect(within(row).getByText('PENDING')).toBeInTheDocument();
  });

  it('a null payload renders the empty state', async () => {
    renderAppAt('/dlq', { handlers: [http.get(`${API}/dlq`, () => ok(null))] });
    expect(await screen.findByText(/no dead|empty|clean/i)).toBeInTheDocument();
  });
});

describe('dashboard fallbacks', () => {
  it('reports a failed CSV export', async () => {
    const user = userEvent.setup();
    renderAppAt('/', {
      handlers: [http.get(`${API}/analytics/export`, () => fail(500, 'INTERNAL', 'x'))],
    });
    await user.click(await screen.findByRole('button', { name: /export/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Download failed with status 500');
  });

  it('a null summary shows the unavailable state', async () => {
    renderAppAt('/', { handlers: [http.get(`${API}/dashboard/summary`, () => ok(null))] });
    expect(await screen.findByText('Dashboard summary unavailable')).toBeInTheDocument();
  });

  it('a summary without a spend series still renders the KPIs', async () => {
    renderAppAt('/', {
      handlers: [
        http.get(`${API}/dashboard/summary`, () =>
          ok({
            inventoryValuePaise: 12345,
            totalUnits: 7,
            lowStockCount: 0,
            openPosCount: 0,
            supplierOnTimeRatePct: null,
            supplierDeliveriesTotal: 0,
          })
        ),
      ],
    });
    expect(await screen.findByText('₹123.45')).toBeInTheDocument();
  });
});

describe('layout with a sparse session', () => {
  it('falls back for an unknown role, a missing name and no organization', async () => {
    renderAppAt('/', {
      handlers: [
        http.get(`${API}/auth/me`, () =>
          ok({
            user: { id: 'u9', orgId: 'o9', email: 'x@y.test', role: 'custom_role' },
            organization: null,
            permissions: { dashboard: ['read'] },
          })
        ),
      ],
    });
    expect(await screen.findByText('Workspace')).toBeInTheDocument();
    expect(screen.getByText(/Signed in as/)).toHaveTextContent('Signed in as (custom_role)');
  });
});
