// Purpose: Pages and components must render sparse or partial API data with their documented fallbacks, never crash or print "undefined".
import { render, screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { DataTable } from '../src/components/DataTable.jsx';
import { ForecastResultSection } from '../src/components/ForecastResultSection.jsx';
import { formatDate, formatDateTime, formatPaise } from '../src/utils/formatters.js';
import { API, fail, ok, renderAppAt } from './harness.jsx';

describe('formatters', () => {
  it('formats paise from integers, strings, fractions, negatives and nothing', () => {
    expect(formatPaise(123456)).toBe('₹1,234.56');
    expect(formatPaise(-5)).toBe('-₹0.05');
    expect(formatPaise(/** @type {any} */ ('250'))).toBe('₹2.50');
    expect(formatPaise(99.9)).toBe('₹0.99');
    expect(formatPaise(null)).toBe('₹0.00');
    expect(formatPaise(undefined)).toBe('₹0.00');
  });

  it('renders a dash for missing dates', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('')).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
    expect(formatDate('2026-03-05T00:00:00.000Z')).toMatch(/2026/);
    expect(formatDateTime('2026-03-05T10:15:00.000Z')).toMatch(/2026/);
  });
});

/** @param {Record<string, unknown>} over */
const forecast = (over = {}) =>
  /** @type {any} */ ({
    totalPredictedQty: 42,
    horizonDays: 14,
    historyDaysCount: 90,
    modelName: 'demand_forecast',
    modelVersion: 'v3',
    algorithm: 'xgboost',
    isBaseline: false,
    granularity: 'daily',
    metrics: { wape: 0.123, empirical_coverage_80: 0.8, mase: 0.9, mae: 1.2, rmse: 2.3, smape: 15 },
    forecast: [{ date: '2026-03-01', predictedQty: 3, lowerBound: 1, upperBound: 5 }],
    featureContributions: [
      { feature: 'lag_1w', value: 4, contribution: 1.5 },
      { feature: 'month', value: 3, contribution: -0.4 },
    ],
    product: { sku: 'SKU-1' },
    ...over,
  });

describe('ForecastResultSection', () => {
  it('explains an insufficient-history result instead of showing a zero forecast', () => {
    render(
      <ForecastResultSection
        result={forecast({
          status: 'insufficient_history',
          historyWeeks: 1,
          totalPredictedQty: 0,
          forecast: [],
          featureContributions: [],
        })}
      />
    );
    expect(
      screen.getByText(
        'Not enough sales history to forecast SKU-1 (1 week; at least 2 needed). Reorders use the historical average instead.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Total Predicted Demand')).not.toBeInTheDocument();
  });

  it('flags a forecast built from only a few weeks of history', () => {
    render(<ForecastResultSection result={forecast({ status: 'low_history', historyWeeks: 3 })} />);
    expect(
      screen.getByText('Based on only 3 weeks of history; treat this forecast with caution.')
    ).toBeInTheDocument();
    expect(screen.getByText('Total Predicted Demand')).toBeInTheDocument();
  });

  it('shows metrics, the model and signed contributions', () => {
    render(<ForecastResultSection result={forecast()} />);
    expect(screen.getByText('xgboost')).toBeInTheDocument();
    expect(screen.getByText('demand_forecast (v3) · daily')).toBeInTheDocument();
    expect(screen.getByText('12.3% / 0.9')).toBeInTheDocument();
    expect(screen.getByText('MAE 1.2 · RMSE 2.3')).toBeInTheDocument();
    expect(screen.getByText('80.0% / 15%')).toBeInTheDocument();
    expect(screen.getByText('+1.5')).toHaveClass('text-success-strong');
    expect(screen.getByText('-0.4')).toHaveClass('text-danger-strong');
  });

  it('labels the baseline and falls back for every missing metric and list', () => {
    render(
      <ForecastResultSection
        result={forecast({
          isBaseline: true,
          granularity: undefined,
          metrics: undefined,
          forecast: undefined,
          featureContributions: undefined,
          product: undefined,
        })}
      />
    );
    expect(screen.getByText('Baseline (seasonal_naive)')).toBeInTheDocument();
    expect(screen.getByText('demand_forecast (v3) · weekly')).toBeInTheDocument();
    expect(screen.getByText('— / —')).toBeInTheDocument();
    expect(screen.getByText('MAE — · RMSE —')).toBeInTheDocument();
    expect(screen.getByText('— / —%')).toBeInTheDocument();
  });

  it('a seasonal_naive algorithm is also the baseline', () => {
    render(<ForecastResultSection result={forecast({ algorithm: 'seasonal_naive' })} />);
    expect(screen.getByText('Baseline (seasonal_naive)')).toBeInTheDocument();
  });
});

describe('DataTable', () => {
  it('with empty meta, counts the rows and stays on page 1 of 1, printing blanks for nulls', () => {
    render(
      <DataTable
        columns={[{ key: 'name', header: 'Name' }]}
        rows={[
          { _id: 'a', name: 'Alpha' },
          { _id: 'b', name: null },
        ]}
        meta={/** @type {any} */ ({})}
        onPageChange={() => {}}
      />
    );
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1 (2 total)')).toBeInTheDocument();
    expect(screen.queryByText('null')).not.toBeInTheDocument();
  });
});

describe('sparse rows on pages', () => {
  it('anomalies: missing product, warehouse, label and severity use fallbacks', async () => {
    renderAppAt('/anomalies', {
      handlers: [
        http.get(`${API}/anomalies`, () =>
          ok([
            {
              _id: 'a1',
              productId: null,
              warehouseId: null,
              anomalyScore: 0.91,
              algorithm: 'robust_zscore',
              datasetLabel: '',
              severity: null,
              status: 'ACKNOWLEDGED',
              createdAt: '2026-03-01T00:00:00.000Z',
            },
          ])
        ),
      ],
    });
    const cell = await screen.findByText('robust_zscore', { exact: false });
    const row = /** @type {HTMLElement} */ (cell.closest('tr'));
    expect(within(row).getAllByText('-')).toHaveLength(2);
    expect(within(row).getByText('synthetic')).toBeInTheDocument();
    expect(within(row).getByText('WARNING')).toBeInTheDocument();
    expect(within(row).getByText('Acknowledged')).toBeInTheDocument();
  });

  it('anomalies: an error without a message gets the default text', async () => {
    renderAppAt('/anomalies', {
      handlers: [http.get(`${API}/anomalies`, () => fail(500, 'INTERNAL', ''))],
    });
    expect(
      await screen.findByText(/Failed to load anomaly alerts|Request failed/)
    ).toBeInTheDocument();
  });

  it('dead letters: a missing status shows PENDING', async () => {
    renderAppAt('/dlq', {
      handlers: [
        http.get(`${API}/dlq`, () =>
          ok([
            {
              _id: 'd1',
              queueName: 'workflows',
              jobName: 'reorder',
              attemptsMade: 3,
              errorMessage: 'boom',
              failedAt: '2026-03-01T00:00:00.000Z',
            },
          ])
        ),
      ],
    });
    expect(await screen.findByText('PENDING')).toBeInTheDocument();
  });

  it('inventory movements: missing product and warehouse show a dash', async () => {
    renderAppAt('/inventory', {
      handlers: [
        http.get(`${API}/inventory/movements`, () =>
          ok([
            {
              _id: 'm1',
              type: 'issue',
              productId: null,
              warehouseId: null,
              quantityDelta: -2,
              createdAt: '2026-03-01T00:00:00.000Z',
            },
          ])
        ),
      ],
    });
    const tab = await screen.findByRole('button', { name: /movement history/i });
    tab.click();
    const delta = await screen.findByText('-2');
    const row = /** @type {HTMLElement} */ (delta.closest('tr'));
    expect(within(row).getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  it('shipments: an error without a message gets the default text', async () => {
    renderAppAt('/shipments', {
      handlers: [http.get(`${API}/shipments`, () => fail(503, 'UNAVAILABLE', ''))],
    });
    expect(await screen.findByText(/Failed to load shipments|Request failed/)).toBeInTheDocument();
  });
});
