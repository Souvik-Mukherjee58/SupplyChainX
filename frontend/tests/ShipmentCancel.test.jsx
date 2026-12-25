// Overnight-5 L2: a shipment that has not reached its last leg can be cancelled from the
// Shipments page, after a confirmation step; the request carries the shipment's version.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, ok, renderAppAt } from './harness.jsx';

/** @param {string} id @param {string} status */
const shipment = (id, status) => ({
  _id: id,
  shipmentNumber: `SHP-${id}`,
  purchaseOrderId: { poNumber: 'PO-1' },
  carrierCode: 'SIM-EXPRESS',
  trackingNumber: `TRK-${id}`,
  status,
  version: 4,
  delayed: false,
  eta: '2026-02-01T00:00:00Z',
  statusHistory: [],
});

const SHIPMENTS = [
  shipment('a', 'IN_TRANSIT'),
  shipment('b', 'OUT_FOR_DELIVERY'),
  shipment('c', 'DELIVERED'),
  shipment('d', 'CANCELLED'),
];

/** @param {any[]} calls */
const handlers = (calls) => [
  http.get(`${API}/shipments`, () => ok(SHIPMENTS)),
  http.post(`${API}/shipments/:id/cancel`, async ({ request }) => {
    calls.push({ path: new URL(request.url).pathname, body: await request.json() });
    return ok({ ...SHIPMENTS[0], status: 'CANCELLED' });
  }),
];

describe('cancelling a shipment (L2)', () => {
  it('asks for confirmation, then cancels with the shipment version', async () => {
    /** @type {any[]} */
    const calls = [];
    renderAppAt('/shipments', { handlers: handlers(calls) });
    const row = (await screen.findByText('SHP-a')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Cancel Shipment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel shipment SHP-a?' });
    expect(calls).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel shipment' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      path: '/api/v1/shipments/a/cancel',
      body: { version: 4, reason: 'Cancelled from the Shipments page' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('dismissing the confirmation sends nothing', async () => {
    /** @type {any[]} */
    const calls = [];
    renderAppAt('/shipments', { handlers: handlers(calls) });
    const row = (await screen.findByText('SHP-a')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Cancel Shipment' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep shipment' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('is offered only before the last leg; finished shipments get no tracking actions', async () => {
    renderAppAt('/shipments', { handlers: handlers([]) });
    await screen.findByText('SHP-a');
    const rowOf = (/** @type {string} */ id) => screen.getByText(`SHP-${id}`).closest('tr');
    expect(within(rowOf('b')).queryByRole('button', { name: 'Cancel Shipment' })).toBeNull();
    for (const id of ['c', 'd']) {
      expect(within(rowOf(id)).queryByRole('button', { name: 'Cancel Shipment' })).toBeNull();
      expect(within(rowOf(id)).queryByRole('button', { name: 'Advance' })).toBeNull();
    }
  });

  it('is not offered to users who cannot update shipments', async () => {
    renderAppAt('/shipments', { handlers: handlers([]), permissions: READ_ONLY_PERMISSIONS });
    const row = (await screen.findByText('SHP-a')).closest('tr');
    expect(within(row).queryByRole('button', { name: 'Cancel Shipment' })).toBeNull();
  });
});
