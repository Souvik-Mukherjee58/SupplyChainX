// Purpose: overnight-7 E1. KPI cards show N/A for a rate with nothing to measure (null), and a real 0 still shows 0%.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OperationalKpiRow } from '../../src/components/DashboardWidgets.jsx';

/** @param {string} title */
const cardValue = (title) => screen.getByText(title).nextElementSibling?.textContent;

describe('KPI cards with nothing to measure (E1)', () => {
  it('show N/A for every null rate', () => {
    render(
      <OperationalKpiRow
        kpis={{
          inventoryTurnover: null,
          stockoutRate: null,
          fulfilmentRate: null,
          fillRate: null,
          onTimeDeliveryRate: null,
          forecastAccuracyRate: null,
          deliveryDelayAccuracyRate: null,
        }}
      />
    );
    for (const title of [
      'Inventory Turnover',
      'Stockout Rate',
      'Fulfilment Rate',
      'Shipment On-Time',
      'Forecast Accuracy',
    ]) {
      expect(cardValue(title)).toBe('N/A');
    }
  });

  it('show a real 0 as 0%, and values as before', () => {
    render(
      <OperationalKpiRow
        kpis={{
          inventoryTurnover: 0.25,
          stockoutRate: 0,
          fulfilmentRate: 0.5,
          fillRate: 0.5,
          onTimeDeliveryRate: 0,
          forecastAccuracyRate: 0.876,
          deliveryDelayAccuracyRate: null,
        }}
      />
    );
    expect(cardValue('Inventory Turnover')).toBe('0.25');
    expect(cardValue('Stockout Rate')).toBe('0%');
    expect(cardValue('Fulfilment Rate')).toBe('50%');
    expect(cardValue('Shipment On-Time')).toBe('0%');
    expect(cardValue('Forecast Accuracy')).toBe('88%');
  });
});
