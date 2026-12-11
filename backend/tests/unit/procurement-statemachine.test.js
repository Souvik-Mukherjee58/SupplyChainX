import { describe, it, expect } from 'vitest';
import {
  REQUISITION_STATUSES,
  REQUISITION_TRANSITIONS,
  PO_STATUSES,
  PO_TRANSITIONS,
  canTransitionRequisition,
  canTransitionPo,
} from '../../src/modules/procurement/schema.js';

describe('Procurement State Machines (1.7)', () => {
  it('validates every allowed and forbidden Requisition transition', () => {
    const allowedPairs = new Set([
      'DRAFT->SUBMITTED',
      'SUBMITTED->APPROVED',
      'SUBMITTED->REJECTED',
      'APPROVED->CONVERTED_TO_PO',
    ]);

    for (const from of REQUISITION_STATUSES) {
      expect(REQUISITION_TRANSITIONS[from]).toBeDefined();
      for (const to of REQUISITION_STATUSES) {
        const expected = allowedPairs.has(`${from}->${to}`);
        expect(canTransitionRequisition(from, to)).toBe(expected);
      }
    }
  });

  it('validates every allowed and forbidden PurchaseOrder transition', () => {
    const allowedPairs = new Set([
      'OPEN->PARTIALLY_RECEIVED',
      'OPEN->RECEIVED',
      'PARTIALLY_RECEIVED->PARTIALLY_RECEIVED',
      'PARTIALLY_RECEIVED->RECEIVED',
      'PARTIALLY_RECEIVED->CLOSED',
      'RECEIVED->CLOSED',
    ]);

    for (const from of PO_STATUSES) {
      expect(PO_TRANSITIONS[from]).toBeDefined();
      for (const to of PO_STATUSES) {
        const expected = allowedPairs.has(`${from}->${to}`);
        expect(canTransitionPo(from, to)).toBe(expected);
      }
    }
  });
});
