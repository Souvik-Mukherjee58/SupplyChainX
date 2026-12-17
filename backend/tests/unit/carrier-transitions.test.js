// Purpose: Pin the pure shipment status transitions every simulated carrier uses: advance order, delay ETA arithmetic and delivery defaults.
import { describe, expect, it } from 'vitest';
import {
  buildAdvanceTransition,
  buildDelayTransition,
  buildDeliverTransition,
} from '../../src/modules/shipments/carrierTransitions.js';

const ETA = '2026-03-10T00:00:00.000Z';
/** @param {Record<string, unknown>} over */
const shipment = (over = {}) =>
  /** @type {any} */ ({ status: 'IN_TRANSIT', eta: ETA, destination: 'Pune DC', ...over });

describe('buildAdvanceTransition', () => {
  it.each([
    ['LABEL_CREATED', 'IN_TRANSIT'],
    ['IN_TRANSIT', 'OUT_FOR_DELIVERY'],
    ['OUT_FOR_DELIVERY', 'DELIVERED'],
    ['DELIVERED', 'DELIVERED'],
    ['DELAYED', 'IN_TRANSIT'],
    ['CANCELLED', 'CANCELLED'],
  ])('%s advances to %s', (from, to) => {
    expect(buildAdvanceTransition(shipment({ status: from }), '', '').nextStatus).toBe(to);
  });

  it('keeps the delay reason and ETA, fills default location and message', () => {
    const t = buildAdvanceTransition(shipment({ status: 'LABEL_CREATED' }), '', '');
    expect(t).toEqual({
      nextStatus: 'IN_TRANSIT',
      nextEta: new Date(ETA),
      delayReason: '',
      defaultLocation: 'Linehaul Transit Center',
      defaultMsg: 'Simulated status transitioned to IN_TRANSIT',
      deliveredAt: null,
    });
  });

  it('prefers the caller location, message and existing delay reason', () => {
    const t = buildAdvanceTransition(
      shipment({ status: 'DELAYED', delayReason: 'Port strike' }),
      'Mumbai',
      'Released'
    );
    expect(t.delayReason).toBe('Port strike');
    expect(t.defaultLocation).toBe('Mumbai');
    expect(t.defaultMsg).toBe('Released');
  });
});

describe('buildDelayTransition', () => {
  it('pushes the later of the promised date and current ETA forward by the delay', () => {
    const later = new Date('2026-03-12T00:00:00.000Z').getTime();
    const t = buildDelayTransition({
      shipment: shipment(),
      expectedMs: later,
      delayHours: 5,
      location: '',
      message: '',
    });
    expect(t.nextStatus).toBe('DELAYED');
    expect(t.nextEta.toISOString()).toBe('2026-03-12T05:00:00.000Z');
    expect(t.delayReason).toBe('Carrier transit delay (+5h beyond promised ETA)');
    expect(t.defaultMsg).toBe(t.delayReason);
    expect(t.defaultLocation).toBe('Customs / Sorting Hub');
    expect(t.deliveredAt).toBeNull();
  });

  it('uses the current ETA when it is already past the promised date', () => {
    const earlier = new Date('2026-03-01T00:00:00.000Z').getTime();
    const t = buildDelayTransition({
      shipment: shipment(),
      expectedMs: earlier,
      delayHours: 2,
      location: 'Chennai Port',
      message: 'Weather hold',
    });
    expect(t.nextEta.toISOString()).toBe('2026-03-10T02:00:00.000Z');
    expect(t.delayReason).toBe('Weather hold');
    expect(t.defaultLocation).toBe('Chennai Port');
  });
});

describe('buildDeliverTransition', () => {
  const now = new Date('2026-03-11T09:30:00.000Z');

  it('delivers at the destination with a default message', () => {
    expect(buildDeliverTransition(shipment(), now, '', '')).toEqual({
      nextStatus: 'DELIVERED',
      nextEta: now,
      delayReason: '',
      defaultLocation: 'Pune DC',
      defaultMsg: 'Delivered at Pune DC',
      deliveredAt: now,
    });
  });

  it('falls back to the receiving dock and keeps caller overrides', () => {
    const noDest = buildDeliverTransition(shipment({ destination: '' }), now, '', '');
    expect(noDest.defaultLocation).toBe('Receiving Dock');
    const t = buildDeliverTransition(shipment({ delayReason: 'Late' }), now, 'Gate 4', 'Signed');
    expect(t.defaultLocation).toBe('Gate 4');
    expect(t.defaultMsg).toBe('Signed');
    expect(t.delayReason).toBe('Late');
  });
});
