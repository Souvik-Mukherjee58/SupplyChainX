import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

/** @param {string} method @param {string} path @param {any[]} sink @param {unknown} [reply] */
function capture(method, path, sink, reply = { _id: 'new' }) {
  return http[method](`${API}${path}`, async ({ request, params }) => {
    const text = await request.text();
    sink.push({ params, body: text ? JSON.parse(text) : null });
    return ok(reply);
  });
}

describe('ProductsPage', () => {
  const PRODUCTS = [
    {
      _id: 'p1',
      sku: 'SKU-1',
      name: 'Valve',
      category: 'valves',
      unit: 'unit',
      unitCostPaise: 12345,
      reorderPoint: 5,
      safetyStock: 2,
    },
  ];

  it('creates a product with integer paise and a preferred supplier', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/products', {
      handlers: [
        http.get(`${API}/products`, () => ok(PRODUCTS)),
        http.get(`${API}/suppliers`, () => ok([{ _id: 's1', code: 'SUP-1', name: 'Acme' }])),
        capture('post', '/products', posted),
      ],
    });
    expect(await screen.findByText('Valve')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add Product' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Product / SKU' });
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'SKU-9');
    await userEvent.type(within(dialog).getByLabelText('Category'), 'pumps');
    await userEvent.type(within(dialog).getByLabelText('Product Name'), 'Pump');
    await userEvent.clear(within(dialog).getByLabelText(/Unit Cost \(Paise\)/));
    await userEvent.type(within(dialog).getByLabelText(/Unit Cost \(Paise\)/), '4999');
    expect(within(dialog).getByText(/₹49\.99/)).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Reorder Point'));
    await userEvent.type(within(dialog).getByLabelText('Reorder Point'), '3');
    await userEvent.clear(within(dialog).getByLabelText('Safety Stock'));
    await userEvent.type(within(dialog).getByLabelText('Safety Stock'), '1');
    await within(dialog).findByRole('option', { name: /Acme/ });
    await userEvent.selectOptions(
      within(dialog).getByLabelText('Preferred Supplier (Optional)'),
      's1'
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Product' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toMatchObject({
      sku: 'SKU-9',
      name: 'Pump',
      category: 'pumps',
      unitCostPaise: 4999,
      reorderPoint: 3,
      safetyStock: 1,
      preferredSupplierId: 's1',
    });
  });

  it('deletes a product and hides write actions for read-only users', async () => {
    /** @type {any[]} */
    const deleted = [];
    const view = renderAppAt('/products', {
      handlers: [
        http.get(`${API}/products`, () => ok(PRODUCTS)),
        capture('delete', '/products/:id', deleted),
      ],
    });
    await userEvent.click(
      within((await screen.findByText('Valve')).closest('tr')).getByRole('button', {
        name: 'Delete',
      })
    );
    await waitFor(() => expect(deleted[0]?.params.id).toBe('p1'));
    view.unmount();

    renderAppAt('/products', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/products`, () => ok(PRODUCTS))],
    });
    await screen.findByText('Valve');
    expect(screen.queryByRole('button', { name: 'Add Product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows the API error inside the dialog', async () => {
    renderAppAt('/products', {
      handlers: [http.post(`${API}/products`, () => fail(409, 'CONFLICT', 'SKU already exists'))],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add Product' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Product / SKU' });
    await userEvent.type(within(dialog).getByLabelText('SKU'), 'SKU-1');
    await userEvent.type(within(dialog).getByLabelText('Category'), 'valves');
    await userEvent.type(within(dialog).getByLabelText('Product Name'), 'Dup');
    await userEvent.clear(within(dialog).getByLabelText(/Unit Cost \(Paise\)/));
    await userEvent.type(within(dialog).getByLabelText(/Unit Cost \(Paise\)/), '1');
    await userEvent.clear(within(dialog).getByLabelText('Reorder Point'));
    await userEvent.type(within(dialog).getByLabelText('Reorder Point'), '0');
    await userEvent.clear(within(dialog).getByLabelText('Safety Stock'));
    await userEvent.type(within(dialog).getByLabelText('Safety Stock'), '0');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Product' }));
    expect(await within(dialog).findByText('SKU already exists')).toBeInTheDocument();
  });
});

describe('WarehousesPage', () => {
  const WAREHOUSES = [
    {
      _id: 'w1',
      code: 'WH-1',
      name: 'Main',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 100,
    },
  ];

  it('creates a warehouse with a nested location and deletes one', async () => {
    /** @type {any[]} */
    const posted = [];
    /** @type {any[]} */
    const deleted = [];
    renderAppAt('/warehouses', {
      handlers: [
        http.get(`${API}/warehouses`, () => ok(WAREHOUSES)),
        capture('post', '/warehouses', posted),
        capture('delete', '/warehouses/:id', deleted),
      ],
    });
    expect(await screen.findByText('Main')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add Warehouse' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Warehouse' });
    await userEvent.type(within(dialog).getByLabelText('Warehouse Code'), 'WH-9');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Overflow');
    await userEvent.type(within(dialog).getByLabelText('City'), 'Nagpur');
    await userEvent.clear(within(dialog).getByLabelText('Capacity (Integer Units)'));
    await userEvent.type(within(dialog).getByLabelText('Capacity (Integer Units)'), '250');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Warehouse' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toMatchObject({
      code: 'WH-9',
      name: 'Overflow',
      location: { city: 'Nagpur', country: 'IN' },
      capacityUnits: 250,
    });

    await userEvent.click(
      within(screen.getByText('Main').closest('tr')).getByRole('button', { name: 'Delete' })
    );
    await waitFor(() => expect(deleted[0]?.params.id).toBe('w1'));
  });

  it('hides write actions for read-only users', async () => {
    renderAppAt('/warehouses', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/warehouses`, () => ok(WAREHOUSES))],
    });
    await screen.findByText('Main');
    expect(screen.queryByRole('button', { name: 'Add Warehouse' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });
});

describe('AnomaliesPage', () => {
  const ALERTS = [
    {
      _id: 'an1',
      productId: { sku: 'SKU-1', name: 'Valve' },
      warehouseId: { code: 'WH-1' },
      anomalyScore: 4.2,
      algorithm: 'robust_zscore',
      datasetLabel: 'synthetic',
      severity: 'critical',
      status: 'OPEN',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  it('acknowledges an open alert and filters by status', async () => {
    /** @type {any[]} */
    const acked = [];
    /** @type {string[]} */
    const statuses = [];
    renderAppAt('/anomalies', {
      handlers: [
        http.get(`${API}/anomalies`, ({ request }) => {
          statuses.push(new URL(request.url).searchParams.get('status') ?? '');
          return ok(ALERTS);
        }),
        capture('post', '/anomalies/:id/acknowledge', acked),
      ],
    });
    const row = (await screen.findByText('SKU-1 (Valve)')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(acked[0]?.params.id).toBe('an1'));

    await userEvent.selectOptions(
      screen.getByLabelText('Filter anomalies by status'),
      'ACKNOWLEDGED'
    );
    await waitFor(() => expect(statuses).toContain('ACKNOWLEDGED'));
  });

  it('hides acknowledge for read-only users and shows the empty state', async () => {
    const view = renderAppAt('/anomalies', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/anomalies`, () => ok(ALERTS))],
    });
    await screen.findByText('SKU-1 (Valve)');
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    view.unmount();

    renderAppAt('/anomalies');
    expect(await screen.findByText('No inventory anomalies detected')).toBeInTheDocument();
  });
});

describe('DlqPage', () => {
  const RECORDS = [
    {
      _id: 'd1',
      jobName: 'inventory.low_stock',
      jobId: 'j1',
      attemptsMade: 5,
      errorMessage: 'ML down',
      status: 'PENDING',
      failedAt: '2026-01-01T00:00:00Z',
    },
    {
      _id: 'd2',
      jobName: 'inventory.anomaly_check',
      jobId: 'j2',
      attemptsMade: 5,
      errorMessage: 'timeout',
      status: 'REPLAYED',
      failedAt: '2026-01-01T00:00:00Z',
    },
  ];

  it('replays a pending job, labels replayed ones, and filters by status', async () => {
    /** @type {any[]} */
    const replayed = [];
    /** @type {string[]} */
    const statuses = [];
    renderAppAt('/dlq', {
      handlers: [
        http.get(`${API}/dlq`, ({ request }) => {
          statuses.push(new URL(request.url).searchParams.get('status') ?? '');
          return ok(RECORDS);
        }),
        capture('post', '/dlq/:id/replay', replayed),
      ],
    });
    const pending = (await screen.findByText('ML down')).closest('tr');
    expect(
      within(screen.getByText('timeout').closest('tr')).getByText('Replayed')
    ).toBeInTheDocument();
    await userEvent.click(within(pending).getByRole('button', { name: 'Replay Job' }));
    await waitFor(() => expect(replayed[0]?.params.id).toBe('d1'));

    await userEvent.selectOptions(screen.getByLabelText('Filter DLQ jobs by status'), 'PENDING');
    await waitFor(() => expect(statuses).toContain('PENDING'));
  });

  it('shows the load error and the empty state', async () => {
    const view = renderAppAt('/dlq', {
      handlers: [http.get(`${API}/dlq`, () => fail(403, 'FORBIDDEN', 'DLQ access denied'))],
    });
    expect(await screen.findByText('DLQ access denied')).toBeInTheDocument();
    view.unmount();
    renderAppAt('/dlq');
    expect(await screen.findByText('Dead-letter queue is empty')).toBeInTheDocument();
  });

  it('hides replay for users without dlq:replay', async () => {
    renderAppAt('/dlq', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/dlq`, () => ok(RECORDS))],
    });
    await screen.findByText('ML down');
    expect(screen.queryByRole('button', { name: 'Replay Job' })).not.toBeInTheDocument();
  });
});

describe('ForecastPage', () => {
  const RESULT = {
    product: { _id: 'p1', sku: 'SKU-1', name: 'Valve' },
    sku: 'SKU-1',
    horizonDays: 21,
    historyDaysCount: 90,
    granularity: 'weekly',
    modelName: 'demand_forecast',
    modelVersion: 'v3',
    algorithm: 'xgboost',
    isBaseline: false,
    metrics: { wape: 0.2, mase: 0.8, mae: 1.1, rmse: 1.5, coverage: 0.81, smape: 0.18 },
    totalPredictedQty: 63,
    forecast: [{ date: '2026-01-05', predictedQty: 21, lowerBound: 15, upperBound: 27 }],
    featureContributions: [{ feature: 'lag_1w', value: 20, contribution: 0.4 }],
  };

  it('runs a forecast for the selected product, scope and horizon', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/forecast', {
      handlers: [
        http.get(`${API}/products`, () => ok([{ _id: 'p1', sku: 'SKU-1', name: 'Valve' }])),
        http.get(`${API}/warehouses`, () => ok([{ _id: 'w1', code: 'WH-1', name: 'Main' }])),
        capture('post', '/forecast/demand', posted, RESULT),
      ],
    });
    expect(await screen.findByText('Ready to forecast demand')).toBeInTheDocument();
    await screen.findByRole('option', { name: /WH-1/ });
    await userEvent.selectOptions(screen.getByLabelText('Warehouse Scope'), 'w1');
    await userEvent.selectOptions(screen.getByLabelText('Horizon (Days)'), '30');
    await userEvent.click(screen.getByRole('button', { name: 'Generate Forecast' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].body).toEqual({ productId: 'p1', horizonDays: 30, warehouseId: 'w1' });
    expect(await screen.findByText('63')).toBeInTheDocument();
    expect(screen.getByText('Step-1 Feature Contributions')).toBeInTheDocument();
  });

  it('reports an ML outage', async () => {
    renderAppAt('/forecast', {
      handlers: [
        http.get(`${API}/products`, () => ok([{ _id: 'p1', sku: 'SKU-1', name: 'Valve' }])),
        http.post(`${API}/forecast/demand`, () =>
          fail(503, 'ML_SERVICE_UNAVAILABLE', 'ML service is unreachable')
        ),
      ],
    });
    await screen.findByRole('option', { name: /SKU-1/ });
    await userEvent.click(screen.getByRole('button', { name: 'Generate Forecast' }));
    expect(await screen.findByText('ML service is unreachable')).toBeInTheDocument();
  });
});
