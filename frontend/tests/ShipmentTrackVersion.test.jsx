// Overnight-5 L4/G17: tracking actions send the shipment's version, so a double click is refused
// by the API instead of advancing the shipment twice.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, ok, renderAppAt } from './harness.jsx';

describe('versioned tracking actions (G17)', () => {
  it('Advance sends the row version', async () => {
    /** @type {any[]} */
    const bodies = [];
    renderAppAt('/shipments', {
      handlers: [
        http.get(`${API}/shipments`, () =>
          ok([
            {
              _id: 's1',
              shipmentNumber: 'SHP-V',
              carrierCode: 'SIM-EXPRESS',
              trackingNumber: 'TRK-V',
              status: 'LABEL_CREATED',
              version: 5,
              delayed: false,
              eta: '2026-02-01T00:00:00Z',
              statusHistory: [],
            },
          ])
        ),
        http.post(`${API}/shipments/:id/track`, async ({ request }) => {
          bodies.push(await request.json());
          return ok({});
        }),
      ],
    });
    const row = (await screen.findByText('SHP-V')).closest('tr');
    await userEvent.click(
      within(/** @type {HTMLElement} */ (row)).getByRole('button', { name: 'Advance' })
    );
    await waitFor(() => expect(bodies).toEqual([{ action: 'advance', version: 5 }]));
  });
});
