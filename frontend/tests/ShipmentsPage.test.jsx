import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

const SHIPMENTS = [
  {
    _id: 'sh1',
    shipmentNumber: 'SHP-1',
    purchaseOrderId: { poNumber: 'PO-1' },
    carrierCode: 'SIM-EXPRESS',
    trackingNumber: 'TRK-1',
    status: 'IN_TRANSIT',
    delayed: false,
    eta: '2026-02-01T00:00:00Z',
    statusHistory: [
      {
        status: 'CREATED',
        location: 'Pune',
        message: 'Label created',
        timestamp: '2026-01-01T00:00:00Z',
      },
      {
        status: 'IN_TRANSIT',
        location: 'Nashik',
        message: 'Departed hub',
        timestamp: '2026-01-02T00:00:00Z',
      },
    ],
  },
  {
    _id: 'sh2',
    shipmentNumber: 'SHP-2',
    purchaseOrderId: null,
    carrierCode: 'SIM-FREIGHT',
    status: 'DELIVERED',
    delayed: false,
    eta: '2026-01-05T00:00:00Z',
    statusHistory: [],
  },
];

const PREDICTION = {
  delayedProbability: 0.72,
  predictedDelayed: true,
  riskLevel: 'high',
  algorithm: 'xgboost',
  modelVersion: 'v7',
  datasetLabel: 'synthetic-v2',
  featureContributions: [
    { feature: 'distance_km', value: 1200, contribution: 0.31 },
    { feature: 'carrier_reliability', value: 0.9, contribution: -0.08 },
  ],
};

/** @param {Array<{ path: string, body: any, headers?: Headers }>} calls */
function handlers(calls) {
  return [
    http.get(`${API}/shipments`, () => ok(SHIPMENTS)),
    http.get(`${API}/procurement/purchase-orders`, () =>
      ok([
        { _id: 'po1', poNumber: 'PO-1', status: 'OPEN' },
        { _id: 'po9', poNumber: 'PO-9', status: 'CLOSED' },
      ])
    ),
    http.post(`${API}/shipments/:id/predict-delay`, async ({ request }) => {
      calls.push({ path: new URL(request.url).pathname, body: await request.json() });
      return ok(PREDICTION);
    }),
    http.post(`${API}/shipments/:id/track`, async ({ request }) => {
      calls.push({ path: new URL(request.url).pathname, body: await request.json() });
      return ok({});
    }),
    http.post(`${API}/shipments`, async ({ request }) => {
      calls.push({
        path: new URL(request.url).pathname,
        body: await request.json(),
        headers: request.headers,
      });
      return ok({ _id: 'sh3' });
    }),
  ];
}

describe('ShipmentsPage', () => {
  it('lists shipments and offers tracking actions only for undelivered ones', async () => {
    renderAppAt('/shipments', { handlers: handlers([]) });
    const inTransit = (await screen.findByText('SHP-1')).closest('tr');
    expect(within(inTransit).getByText('PO-1')).toBeInTheDocument();
    expect(within(inTransit).getByRole('button', { name: 'Advance' })).toBeInTheDocument();
    const delivered = screen.getByText('SHP-2').closest('tr');
    expect(within(delivered).queryByRole('button', { name: 'Advance' })).not.toBeInTheDocument();
    expect(within(delivered).getByRole('button', { name: 'History (0)' })).toBeInTheDocument();
  });

  it('sends advance, delay and deliver tracking events', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/shipments', { handlers: handlers(calls) });
    const row = (await screen.findByText('SHP-1')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Advance' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Simulate Delay' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Mark Delivered' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.map((c) => c.body)).toEqual([
      { action: 'advance' },
      { action: 'delay', delayHours: 48 },
      { action: 'deliver' },
    ]);
    expect(calls[0]?.path).toBe('/api/v1/shipments/sh1/track');
  });

  it('shows the ML delay prediction breakdown and dismisses it', async () => {
    /** @type {Array<{ path: string, body: any }>} */
    const calls = [];
    renderAppAt('/shipments', { handlers: handlers(calls) });
    const row = (await screen.findByText('SHP-1')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Predict Delay Risk' }));
    const panel = await screen.findByRole('region', {
      name: 'Delivery Delay Prediction Breakdown',
    });
    expect(within(panel).getByText(/72%/)).toBeInTheDocument();
    expect(within(panel).getByText(/HIGH/)).toBeInTheDocument();
    expect(within(panel).getByText('+0.31')).toBeInTheDocument();
    expect(within(panel).getByText('-0.08')).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({ weatherRiskScore: 0.45 });
    await userEvent.click(within(panel).getByRole('button', { name: 'Dismiss' }));
    expect(
      screen.queryByRole('region', { name: 'Delivery Delay Prediction Breakdown' })
    ).not.toBeInTheDocument();
  });

  it('opens the tracking history timeline', async () => {
    renderAppAt('/shipments', { handlers: handlers([]) });
    const row = (await screen.findByText('SHP-1')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'History (2)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tracking History: SHP-1' });
    expect(within(dialog).getByText('Departed hub')).toBeInTheDocument();
    expect(within(dialog).getByText(/IN_TRANSIT · Nashik/)).toBeInTheDocument();
  });

  it('creates a shipment for an open PO with an idempotency key', async () => {
    /** @type {Array<{ path: string, body: any, headers?: Headers }>} */
    const calls = [];
    renderAppAt('/shipments', { handlers: handlers(calls) });
    await userEvent.click(await screen.findByRole('button', { name: 'Create Shipment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create Simulated Shipment' });
    await within(dialog).findByRole('option', { name: 'PO-1 (OPEN)' });
    expect(within(dialog).queryByRole('option', { name: /PO-9/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText('Purchase Order'), 'po1');
    await userEvent.selectOptions(
      within(dialog).getByLabelText('Simulated Carrier Adapter'),
      'SIM-COASTAL'
    );
    fireEvent.change(within(dialog).getByLabelText('Distance (km)'), { target: { value: '900' } });
    fireEvent.change(within(dialog).getByLabelText('Initial Delay Hours (Sim)'), {
      target: { value: '6' },
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Shipment' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({
      purchaseOrderId: 'po1',
      carrierCode: 'SIM-COASTAL',
      distanceKm: 900,
      simulatedDelayHours: 6,
    });
    expect(calls[0]?.headers?.get('Idempotency-Key')).toMatch(/^ui-shp-/);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('surfaces tracking API errors as an alert', async () => {
    renderAppAt('/shipments', {
      handlers: [
        http.post(`${API}/shipments/sh1/track`, () =>
          fail(409, 'INVALID_STATE', 'Shipment cannot advance from this state')
        ),
        ...handlers([]),
      ],
    });
    const row = (await screen.findByText('SHP-1')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Advance' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Shipment cannot advance from this state'
    );
  });

  it('hides create and tracking actions from read-only users', async () => {
    renderAppAt('/shipments', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: handlers([]),
    });
    await screen.findByText('SHP-1');
    expect(screen.queryByRole('button', { name: 'Create Shipment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Advance' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Predict Delay Risk' })).toHaveLength(2);
  });

  it('shows the empty state', async () => {
    renderAppAt('/shipments');
    expect(await screen.findByText('No shipments tracked yet')).toBeInTheDocument();
  });
});
