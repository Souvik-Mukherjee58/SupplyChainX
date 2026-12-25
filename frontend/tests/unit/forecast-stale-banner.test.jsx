// Overnight-5 L4/G13: a forecast served from the last known result while the ML service is down
// is marked stale by the API, and the page says so.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('recharts', async () => {
  const React = await import('react');
  const Box = ({ children }) => React.createElement('div', null, children);
  return {
    ResponsiveContainer: Box,
    ComposedChart: Box,
    Area: () => null,
    Line: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
    Legend: () => null,
  };
});

const { ForecastResultSection } = await import('../../src/components/ForecastResultSection.jsx');

const base = {
  product: { sku: 'SKU-1' },
  horizonDays: 14,
  totalPredictedQty: 6,
  forecast: [{ date: '2026-12-28', predictedQty: 3, lowerBound: 1, upperBound: 5 }],
  featureContributions: [],
  metrics: {},
  modelVersion: 'v1',
  algorithm: 'xgboost',
};

describe('stale forecast banner (G13)', () => {
  it('says a fallback forecast is the last known one', () => {
    render(<ForecastResultSection result={/** @type {any} */ ({ ...base, stale: true })} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'The forecasting service is unavailable: showing the last known forecast.'
    );
  });

  it('shows nothing extra for a fresh forecast', () => {
    render(<ForecastResultSection result={/** @type {any} */ (base)} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
