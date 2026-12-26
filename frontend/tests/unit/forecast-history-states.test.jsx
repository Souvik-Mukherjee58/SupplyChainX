// Purpose: overnight-7 E2. The Demand Forecast result says plainly when history is too short for a reliable forecast (how much exists, how much is needed) and labels the chart as weekly totals.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ForecastResultSection } from '../../src/components/ForecastResultSection.jsx';

/** @param {Record<string, unknown>} over */
const result = (over = {}) =>
  /** @type {any} */ ({
    totalPredictedQty: 6,
    horizonDays: 14,
    historyDaysCount: 60,
    modelName: 'demand_forecast',
    modelVersion: 'v9',
    algorithm: 'xgboost',
    granularity: 'weekly',
    status: 'ok',
    historyWeeks: 20,
    metrics: {},
    forecast: [
      { date: '2026-12-21', predictedQty: 3, lowerBound: 1, upperBound: 5 },
      { date: '2026-12-28', predictedQty: 3, lowerBound: 1, upperBound: 6 },
    ],
    featureContributions: [],
    product: { sku: 'SKU-7' },
    ...over,
  });

const HEADING = 'Not enough history for a reliable forecast';

describe('forecast history states (E2)', () => {
  it('ok: no history warning, a weekly chart', () => {
    render(<ForecastResultSection result={result()} />);
    expect(screen.queryByText(HEADING)).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Weekly Forecast & 80% Prediction Interval \(SKU-7\)/ })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Each point is the predicted total for the week starting on its date/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/interval is not shown/)).not.toBeInTheDocument();
  });

  it('low history: a clear notice above the chart with weeks held and needed', () => {
    render(<ForecastResultSection result={result({ status: 'low_history', historyWeeks: 7 })} />);
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent(HEADING);
    expect(notice).toHaveTextContent(
      'Based on only 7 weeks of history; treat this forecast with caution.'
    );
    expect(notice).toHaveTextContent(
      'A reliable forecast needs at least 8 weeks of sales history; this product has 7.'
    );
    const chartHeading = screen.getByRole('heading', { name: /Weekly Forecast/ });
    expect(
      notice.compareDocumentPosition(chartHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('low history with one week: singular wording', () => {
    render(<ForecastResultSection result={result({ status: 'low_history', historyWeeks: 1 })} />);
    expect(screen.getByRole('status')).toHaveTextContent('this product has 1.');
    expect(screen.getByRole('status')).toHaveTextContent('Based on only 1 week of history');
  });

  it('insufficient history: the notice instead of the chart, with weeks held and needed', () => {
    render(
      <ForecastResultSection
        result={result({
          status: 'insufficient_history',
          historyWeeks: 1,
          forecast: [],
          totalPredictedQty: 0,
        })}
      />
    );
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent(HEADING);
    expect(notice).toHaveTextContent('(1 week; at least 2 needed)');
    expect(notice).toHaveTextContent(
      'A reliable forecast needs at least 8 weeks of sales history.'
    );
    expect(screen.queryByRole('heading', { name: /Weekly Forecast/ })).not.toBeInTheDocument();
  });

  it('says so instead of drawing a partial band when a week has no valid interval', () => {
    render(
      <ForecastResultSection
        result={result({
          forecast: [
            { date: '2026-12-21', predictedQty: 3, lowerBound: 1, upperBound: 5 },
            { date: '2026-12-28', predictedQty: 3 },
          ],
        })}
      />
    );
    expect(
      screen.getByText(
        /The 80% interval is not shown: the forecast did not include a valid interval for every week\./
      )
    ).toBeInTheDocument();
  });
});
