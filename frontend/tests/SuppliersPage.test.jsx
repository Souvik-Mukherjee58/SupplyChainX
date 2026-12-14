import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, READ_ONLY_PERMISSIONS, fail, ok, renderAppAt } from './harness.jsx';

const SUPPLIERS = [
  {
    _id: 's1',
    code: 'SUP-1',
    name: 'Acme Supply',
    category: 'valves',
    contact: { name: 'Ana', email: 'ana@acme.test' },
    leadTimeDays: 7,
    totalDeliveries: 4,
    onTimeDeliveries: 3,
    documents: [{ _id: 'd1', name: 'iso.pdf' }],
  },
  {
    _id: 's2',
    code: 'SUP-2',
    name: 'New Vendor',
    category: 'pumps',
    contact: { name: 'Bo', email: 'bo@nv.test' },
    leadTimeDays: 14,
    totalDeliveries: 0,
    onTimeDeliveries: 0,
    documents: [],
  },
];

describe('SuppliersPage', () => {
  it('lists suppliers with on-time rate and document counts', async () => {
    renderAppAt('/suppliers', { handlers: [http.get(`${API}/suppliers`, () => ok(SUPPLIERS))] });
    const acme = (await screen.findByText('Acme Supply')).closest('tr');
    expect(within(acme).getByText('75% (3/4)')).toBeInTheDocument();
    expect(within(acme).getByText('1 doc(s)')).toBeInTheDocument();
    expect(
      within(screen.getByText('New Vendor').closest('tr')).getByText('No deliveries')
    ).toBeInTheDocument();
  });

  it('sends the search term to the API', async () => {
    /** @type {string[]} */
    const searches = [];
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, ({ request }) => {
          searches.push(new URL(request.url).searchParams.get('search') ?? '');
          return ok(SUPPLIERS);
        }),
      ],
    });
    await screen.findByText('Acme Supply');
    await userEvent.type(screen.getByLabelText('Search suppliers'), 'acme');
    await waitFor(() => expect(searches).toContain('acme'));
  });

  it('creates a supplier with nested contact and document metadata', async () => {
    /** @type {any[]} */
    const posted = [];
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, () => ok(SUPPLIERS)),
        http.post(`${API}/suppliers`, async ({ request }) => {
          posted.push(await request.json());
          return ok({ _id: 's3' });
        }),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add Supplier' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Supplier' });
    await userEvent.type(within(dialog).getByLabelText('Supplier Code'), 'SUP-9');
    await userEvent.type(within(dialog).getByLabelText('Category'), 'fasteners');
    await userEvent.type(within(dialog).getByLabelText('Company Name'), 'Bolt Co');
    await userEvent.type(within(dialog).getByLabelText('Contact Name'), 'Cy');
    await userEvent.type(within(dialog).getByLabelText('Contact Email'), 'cy@bolt.test');
    await userEvent.clear(within(dialog).getByLabelText('Lead Time (Days)'));
    await userEvent.type(within(dialog).getByLabelText('Lead Time (Days)'), '9');
    await userEvent.type(within(dialog).getByLabelText('Compliance Doc (Optional)'), 'iso.pdf');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Supplier' }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      code: 'SUP-9',
      name: 'Bolt Co',
      category: 'fasteners',
      contact: { name: 'Cy', email: 'cy@bolt.test', phone: '' },
      leadTimeDays: 9,
      documents: [{ name: 'iso.pdf', docType: 'certification', sizeBytes: 0 }],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows validation errors and keeps the dialog open on an API error', async () => {
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, () => ok(SUPPLIERS)),
        http.post(`${API}/suppliers`, () => fail(409, 'CONFLICT', 'Supplier code already exists')),
      ],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add Supplier' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Supplier' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Supplier' }));
    expect(await within(dialog).findByText('Valid email required')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText('Supplier Code'), 'SUP-1');
    await userEvent.type(within(dialog).getByLabelText('Category'), 'valves');
    await userEvent.type(within(dialog).getByLabelText('Company Name'), 'Dup Co');
    await userEvent.type(within(dialog).getByLabelText('Contact Name'), 'Di');
    await userEvent.type(within(dialog).getByLabelText('Contact Email'), 'di@dup.test');
    await userEvent.type(within(dialog).getByLabelText('Lead Time (Days)'), '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Supplier' }));
    expect(await within(dialog).findByText('Supplier code already exists')).toBeInTheDocument();
  });

  it('uploads a compliance document and reports success or the API error', async () => {
    let attempt = 0;
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, () => ok(SUPPLIERS)),
        http.post(`${API}/suppliers/s1/documents`, () => {
          attempt += 1;
          return attempt === 1
            ? ok({ _id: 'd2' })
            : fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'File type not allowed');
        }),
      ],
    });
    const row = (await screen.findByText('Acme Supply')).closest('tr');
    const input = within(row).getByLabelText('Upload PDF/Img');
    await userEvent.upload(input, new File(['%PDF-1.4'], 'cert.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Uploaded cert.pdf safely');

    await userEvent.upload(input, new File(['x'], 'bad.pdf', { type: 'application/pdf' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('File type not allowed')
    );
  });

  it('deletes a supplier', async () => {
    /** @type {string[]} */
    const deleted = [];
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, () => ok(SUPPLIERS)),
        http.delete(`${API}/suppliers/:id`, ({ params }) => {
          deleted.push(String(params.id));
          return ok({ deleted: true });
        }),
      ],
    });
    const row = (await screen.findByText('New Vendor')).closest('tr');
    await userEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toEqual(['s2']));
  });

  it('hides create, upload and delete from read-only users', async () => {
    renderAppAt('/suppliers', {
      role: 'analyst',
      permissions: READ_ONLY_PERMISSIONS,
      handlers: [http.get(`${API}/suppliers`, () => ok(SUPPLIERS))],
    });
    await screen.findByText('Acme Supply');
    expect(screen.queryByRole('button', { name: 'Add Supplier' })).not.toBeInTheDocument();
    expect(screen.queryByText('Upload PDF/Img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows the error state when the list fails', async () => {
    renderAppAt('/suppliers', {
      handlers: [
        http.get(`${API}/suppliers`, () => fail(500, 'INTERNAL_ERROR', 'Suppliers unavailable')),
      ],
    });
    expect(await screen.findByText('Suppliers unavailable')).toBeInTheDocument();
  });
});
