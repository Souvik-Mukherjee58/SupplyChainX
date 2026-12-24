// Purpose: H3 (audit A13). Shipment statuses move only along the carrier flow, terminal statuses never move, and each status allows editing only the details that can still change.
import { describe, expect, it } from 'vitest';
import {
  canTransitionShipment,
  editableFields,
  forbiddenEdits,
} from '../../src/modules/shipments/shipmentStateMachine.js';

describe('canTransitionShipment', () => {
  it.each([
    ['LABEL_CREATED', 'IN_TRANSIT'],
    ['LABEL_CREATED', 'DELAYED'],
    ['LABEL_CREATED', 'DELIVERED'],
    ['LABEL_CREATED', 'CANCELLED'],
    ['IN_TRANSIT', 'OUT_FOR_DELIVERY'],
    ['IN_TRANSIT', 'DELAYED'],
    ['IN_TRANSIT', 'DELIVERED'],
    ['IN_TRANSIT', 'CANCELLED'],
    ['DELAYED', 'IN_TRANSIT'],
    ['DELAYED', 'DELAYED'],
    ['DELAYED', 'OUT_FOR_DELIVERY'],
    ['DELAYED', 'DELIVERED'],
    ['DELAYED', 'CANCELLED'],
    ['OUT_FOR_DELIVERY', 'DELIVERED'],
    ['OUT_FOR_DELIVERY', 'DELAYED'],
  ])('allows %s -> %s', (from, to) => {
    expect(canTransitionShipment(from, to)).toBe(true);
  });

  it.each([
    ['DELIVERED', 'IN_TRANSIT'],
    ['DELIVERED', 'DELAYED'],
    ['DELIVERED', 'DELIVERED'],
    ['CANCELLED', 'IN_TRANSIT'],
    ['CANCELLED', 'DELIVERED'],
    ['OUT_FOR_DELIVERY', 'IN_TRANSIT'],
    ['OUT_FOR_DELIVERY', 'CANCELLED'],
    ['OUT_FOR_DELIVERY', 'OUT_FOR_DELIVERY'],
    ['IN_TRANSIT', 'LABEL_CREATED'],
    ['IN_TRANSIT', 'IN_TRANSIT'],
    ['LABEL_CREATED', 'OUT_FOR_DELIVERY'],
    ['LABEL_CREATED', 'LABEL_CREATED'],
    ['UNKNOWN', 'IN_TRANSIT'],
  ])('forbids %s -> %s', (from, to) => {
    expect(canTransitionShipment(from, to)).toBe(false);
  });
});

describe('editable fields by status', () => {
  it('narrow as the shipment moves, and nothing changes once it is delivered or cancelled', () => {
    expect(editableFields('LABEL_CREATED')).toEqual([
      'origin',
      'destination',
      'distanceKm',
      'expectedDeliveryDate',
    ]);
    expect(editableFields('IN_TRANSIT')).toEqual([
      'destination',
      'distanceKm',
      'expectedDeliveryDate',
    ]);
    expect(editableFields('DELAYED')).toEqual([
      'destination',
      'distanceKm',
      'expectedDeliveryDate',
    ]);
    expect(editableFields('OUT_FOR_DELIVERY')).toEqual(['expectedDeliveryDate']);
    expect(editableFields('DELIVERED')).toEqual([]);
    expect(editableFields('CANCELLED')).toEqual([]);
    expect(editableFields('UNKNOWN')).toEqual([]);
  });

  it('forbiddenEdits names the fields the status does not allow', () => {
    expect(forbiddenEdits('IN_TRANSIT', ['origin', 'destination'])).toEqual(['origin']);
    expect(forbiddenEdits('LABEL_CREATED', ['origin', 'destination'])).toEqual([]);
    expect(forbiddenEdits('DELIVERED', ['expectedDeliveryDate'])).toEqual(['expectedDeliveryDate']);
    expect(forbiddenEdits('OUT_FOR_DELIVERY', [])).toEqual([]);
  });
});
