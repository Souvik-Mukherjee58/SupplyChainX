// J6 / audit-2 G2: the web app can cancel an OPEN purchase order (no receipts) and a DRAFT or
// APPROVED requisition, for the roles that close orders and review requisitions.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  PoActionButtons,
  RequisitionActionButtons,
} from '../../src/components/ProcurementActionButtons.jsx';

const po = (/** @type {string} */ status) => /** @type {any} */ ({ _id: 'p1', status, version: 3 });
const req = (/** @type {string} */ status) =>
  /** @type {any} */ ({ _id: 'r1', status, version: 2, requesterId: 'u9' });

describe('cancel buttons (G2)', () => {
  it('an OPEN purchase order can be cancelled; one with receipts cannot', async () => {
    const onCancel = vi.fn();
    const props = { canReceivePo: true, canClosePo: true, onReceive: vi.fn(), onClose: vi.fn() };
    const { unmount } = render(<PoActionButtons row={po('OPEN')} {...props} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel PO' }));
    expect(onCancel).toHaveBeenCalledWith(po('OPEN'));
    unmount();
    render(<PoActionButtons row={po('PARTIALLY_RECEIVED')} {...props} onCancel={onCancel} />);
    expect(screen.queryByRole('button', { name: 'Cancel PO' })).not.toBeInTheDocument();
  });

  it('no Cancel PO without the close permission', () => {
    render(
      <PoActionButtons
        row={po('OPEN')}
        canReceivePo
        canClosePo={false}
        onReceive={vi.fn()}
        onClose={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: 'Cancel PO' })).not.toBeInTheDocument();
  });

  it.each(['DRAFT', 'APPROVED'])(
    'a %s requisition can be cancelled by a reviewer',
    async (status) => {
      const onAction = vi.fn();
      render(
        <RequisitionActionButtons
          row={req(status)}
          userId="u1"
          canCreateReq
          canApproveReq
          canRejectReq
          canCreatePo
          onAction={onAction}
          onOpenPo={vi.fn()}
        />
      );
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onAction).toHaveBeenCalledWith({ id: 'r1', action: 'cancel', body: { version: 2 } });
    }
  );

  it.each([
    ['SUBMITTED', true],
    ['DRAFT', false],
  ])('no Cancel for a %s requisition (reviewer: %s)', (status, canApproveReq) => {
    render(
      <RequisitionActionButtons
        row={req(status)}
        userId="u1"
        canCreateReq
        canApproveReq={canApproveReq}
        canRejectReq={canApproveReq}
        canCreatePo
        onAction={vi.fn()}
        onOpenPo={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });
});
