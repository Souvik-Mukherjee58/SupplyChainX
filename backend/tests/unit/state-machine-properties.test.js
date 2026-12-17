// Purpose: Property tests for the requisition, purchase-order and shipment state machines: closed state sets, terminal states, no way back, and monotone carrier progress.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PO_STATUSES, REQUISITION_STATUSES, SHIPMENT_STATUSES } from '@supplychainx/shared/domain';
import {
  canTransitionPo,
  canTransitionRequisition,
  PO_TRANSITIONS,
  REQUISITION_TRANSITIONS,
} from '../../src/modules/procurement/schema.js';
import {
  buildAdvanceTransition,
  buildDelayTransition,
  buildDeliverTransition,
} from '../../src/modules/shipments/carrierTransitions.js';

const RUNS = { seed: 20261217, numRuns: 500 };

/**
 * Apply random requested transitions, keeping only the allowed ones, and return the path taken.
 * @param {readonly string[]} states
 * @param {(from: string, to: string) => boolean} allowed
 * @param {string} start
 * @param {number[]} picks
 */
function walk(states, allowed, start, picks) {
  const path = [start];
  let current = start;
  for (const pick of picks) {
    const target = states[pick % states.length] ?? current;
    if (allowed(current, target)) {
      current = target;
      path.push(current);
    }
  }
  return path;
}

/** @param {Record<string, readonly string[]>} table */
function rank(table) {
  // Longest distance from the start state; a valid machine without cycles (besides self-loops)
  // never moves to a lower rank.
  /** @type {Record<string, number>} */
  const depth = {};
  const visit = (/** @type {string} */ s, /** @type {number} */ d) => {
    if ((depth[s] ?? -1) >= d) return;
    depth[s] = d;
    for (const next of table[s] ?? []) if (next !== s) visit(next, d + 1);
  };
  visit(Object.keys(table)[0] ?? '', 0);
  return depth;
}

describe.each([
  {
    name: 'requisition',
    states: REQUISITION_STATUSES,
    table: REQUISITION_TRANSITIONS,
    allowed: canTransitionRequisition,
    start: 'DRAFT',
  },
  {
    name: 'purchase order',
    states: PO_STATUSES,
    table: PO_TRANSITIONS,
    allowed: canTransitionPo,
    start: 'OPEN',
  },
])('$name state machine', ({ states, table, allowed, start }) => {
  it('the transition table covers exactly the shared status set', () => {
    expect(Object.keys(table).sort()).toEqual([...states].sort());
    for (const targets of Object.values(table)) {
      for (const t of targets) expect(states).toContain(t);
    }
  });

  it('every random walk stays inside the status set and never moves backwards', () => {
    const depth = rank(table);
    fc.assert(
      fc.property(fc.array(fc.nat(), { maxLength: 40 }), (picks) => {
        const path = walk(states, allowed, start, picks);
        for (let i = 1; i < path.length; i += 1) {
          const prev = path[i - 1] ?? '';
          const next = path[i] ?? '';
          expect(states).toContain(next);
          expect(depth[next] ?? -1).toBeGreaterThanOrEqual(depth[prev] ?? 0);
        }
      }),
      RUNS
    );
  });

  it('terminal states accept no transition and unknown states allow none', () => {
    fc.assert(
      fc.property(fc.constantFrom(...states), fc.string(), (to, junk) => {
        for (const [from, targets] of Object.entries(table)) {
          if (targets.length === 0) expect(allowed(from, to)).toBe(false);
        }
        expect(allowed(junk + '\u0000', to)).toBe(false);
        expect(allowed(start, junk + '\u0000')).toBe(false);
      }),
      RUNS
    );
  });
});

const FLOW = ['LABEL_CREATED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'];

describe('shipment carrier transitions', () => {
  it('advancing never leaves the status set and never goes backwards along the flow', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SHIPMENT_STATUSES), fc.nat({ max: 10 }), (start, steps) => {
        let state = /** @type {any} */ ({ status: start, eta: '2026-01-01T00:00:00Z' });
        for (let i = 0; i < steps; i += 1) {
          const t = buildAdvanceTransition(state, '', '');
          expect(SHIPMENT_STATUSES).toContain(t.nextStatus);
          const before = FLOW.indexOf(state.status === 'DELAYED' ? 'LABEL_CREATED' : state.status);
          const after = FLOW.indexOf(t.nextStatus);
          if (before >= 0) expect(after).toBeGreaterThanOrEqual(before);
          state = { ...state, status: t.nextStatus };
        }
        if (start !== 'CANCELLED' && steps >= 5) expect(state.status).toBe('DELIVERED');
        if (start === 'CANCELLED') expect(state.status).toBe('CANCELLED');
      }),
      RUNS
    );
  });

  it('a delay never moves the ETA earlier and delivering always stamps the time', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2025-01-01'), max: new Date('2027-01-01'), noInvalidDate: true }),
        fc.date({ min: new Date('2025-01-01'), max: new Date('2027-01-01'), noInvalidDate: true }),
        fc.integer({ min: 1, max: 240 }),
        (eta, promised, hours) => {
          const shipment = /** @type {any} */ ({ status: 'IN_TRANSIT', eta: eta.toISOString() });
          const t = buildDelayTransition({
            shipment,
            expectedMs: promised.getTime(),
            delayHours: hours,
            location: '',
            message: '',
          });
          expect(t.nextStatus).toBe('DELAYED');
          expect(t.nextEta.getTime()).toBe(
            Math.max(eta.getTime(), promised.getTime()) + hours * 3_600_000
          );
          const now = new Date(promised.getTime());
          const d = buildDeliverTransition(shipment, now, '', '');
          expect(d.nextStatus).toBe('DELIVERED');
          expect(d.deliveredAt).toBe(now);
        }
      ),
      RUNS
    );
  });
});
