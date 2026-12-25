// Overnight-5 L3 (F20): an anomaly alert can be resolved from the web app. The Resolve action is
// offered only for alerts the endpoint accepts (OPEN or ACKNOWLEDGED) and only to users who may
// acknowledge alerts (the permission POST /anomalies/:id/resolve requires). L6/R3: a refused resolve
// or acknowledge is shown on the page and the list is reloaded.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

/** @param {string} id @param {string} status */
const alert = (id, status) => ({
  _id: id,
  productId: { sku: `SKU-${id}`, name: 'Part' },
  warehouseId: { code: 'WH' },
  anomalyScore: 4.2,
  algorithm: 'robust_zscore',
  severity: 'critical',
  status,
  createdAt: '2026-03-01T00:00:00.000Z',
});

/** @param {string[]} resolved */
const handlers = (resolved) => [
  http.get(`${API}/anomalies`, () =>
    ok([alert('o', 'OPEN'), alert('k', 'ACKNOWLEDGED'), alert('r', 'RESOLVED')])
  ),
  http.post(`${API}/anomalies/:id/resolve`, async ({ params, request }) => {
    resolved.push(`${params['id']} ${JSON.stringify(await request.json())}`);
    return ok(alert(String(params['id']), 'RESOLVED'));
  }),
];

const rowOf = async (/** @type {string} */ id) =>
  /** @type {HTMLElement} */ ((await screen.findByText(`SKU-${id} (Part)`)).closest('tr'));

describe('resolving an anomaly alert (L3)', () => {
  it('resolves an open and an acknowledged alert', async () => {
    /** @type {string[]} */
    const resolved = [];
    renderAppAt('/anomalies', { handlers: handlers(resolved) });
    await userEvent.click(within(await rowOf('o')).getByRole('button', { name: 'Resolve' }));
    await userEvent.click(within(await rowOf('k')).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(resolved).toHaveLength(2));
    expect(resolved).toEqual([
      // R3: no made-up note; the audit records who resolved it.
      'o {}',
      'k {}',
    ]);
  });

  it('a resolved alert offers no action', async () => {
    renderAppAt('/anomalies', { handlers: handlers([]) });
    const row = await rowOf('r');
    expect(within(row).queryByRole('button')).toBeNull();
    expect(within(row).getByText('Resolved')).toBeInTheDocument();
  });

  it('is not offered to users who cannot acknowledge alerts', async () => {
    renderAppAt('/anomalies', { handlers: handlers([]), permissions: READ_ONLY_PERMISSIONS });
    const row = await rowOf('o');
    expect(within(row).queryByRole('button', { name: 'Resolve' })).toBeNull();
  });

  it('the status filter offers RESOLVED', async () => {
    renderAppAt('/anomalies', { handlers: handlers([]) });
    const filter = await screen.findByRole('combobox', { name: 'Filter anomalies by status' });
    expect(within(filter).getByRole('option', { name: 'RESOLVED' })).toBeInTheDocument();
  });
  it.each([
    ['Resolve', 'resolve'],
    ['Acknowledge', 'acknowledge'],
  ])('R3: a refused %s is shown and the list is reloaded', async (button, action) => {
    let listed = 0;
    renderAppAt('/anomalies', {
      handlers: [
        http.get(`${API}/anomalies`, () => {
          listed += 1;
          return ok([alert('o', 'OPEN')]);
        }),
        http.post(`${API}/anomalies/:id/${action}`, () =>
          fail(409, 'INVALID_STATE', 'Alert was already resolved by someone else')
        ),
      ],
    });
    await userEvent.click(within(await rowOf('o')).getByRole('button', { name: button }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Alert was already resolved by someone else'
    );
    await waitFor(() => expect(listed).toBe(2));
  });
  it('F1: the page shows the refusal of the latest action only', async () => {
    renderAppAt('/anomalies', {
      handlers: [
        http.get(`${API}/anomalies`, () => ok([alert('o', 'OPEN'), alert('k', 'ACKNOWLEDGED')])),
        http.post(`${API}/anomalies/:id/acknowledge`, () =>
          fail(409, 'INVALID_STATE', 'Acknowledge refused')
        ),
        http.post(`${API}/anomalies/:id/resolve`, ({ params }) =>
          params['id'] === 'o'
            ? fail(409, 'INVALID_STATE', 'Resolve refused')
            : ok(alert('k', 'RESOLVED'))
        ),
      ],
    });
    const click = async (/** @type {string} */ id, /** @type {string} */ name) =>
      userEvent.click(within(await rowOf(id)).getByRole('button', { name }));
    await click('o', 'Resolve');
    expect(await screen.findByRole('alert')).toHaveTextContent('Resolve refused');
    await click('o', 'Acknowledge');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Acknowledge refused'));
    await click('k', 'Resolve');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
