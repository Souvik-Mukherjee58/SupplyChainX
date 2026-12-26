// Purpose: Renders a demand forecast with intervals and explanations separately from the query form.
// @ts-check
import { MIN_HISTORY_WEEKS, RELIABLE_HISTORY_WEEKS } from '../utils/forecastChartData.js';
import { ForecastChartCard } from './ForecastChart.jsx';

/** @typedef {import('../types/operations.js').ForecastResponseDto} ForecastResponseDto */

/** @param {{ label: string, value: string, subtitle: string }} props */
function ForecastKpiCard({ label, value, subtitle }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs uppercase text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-bold">{value}</p>
      <p className="text-xs text-muted-foreground">{subtitle}</p>
    </div>
  );
}

/** @param {ForecastResponseDto} result */
function formatForecastModel(result) {
  return result.isBaseline || result.algorithm === 'seasonal_naive'
    ? 'Baseline (seasonal_naive)'
    : result.algorithm;
}

/** @param {{ result: ForecastResponseDto }} props */
function ForecastKpiCards({ result }) {
  const m = result.metrics ?? {};
  const wapeText = m.wape !== undefined ? `${(m.wape * 100).toFixed(1)}%` : '—';
  const covText =
    m.empirical_coverage_80 !== undefined ? `${(m.empirical_coverage_80 * 100).toFixed(1)}%` : '—';

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <ForecastKpiCard
        label="Total Predicted Demand"
        value={String(result.totalPredictedQty)}
        subtitle={`Next ${result.horizonDays} days (${result.historyDaysCount} org history days)`}
      />
      <ForecastKpiCard
        label="Active ML Model"
        value={formatForecastModel(result)}
        subtitle={`${result.modelName} (${result.modelVersion}) · ${result.granularity ?? 'weekly'}`}
      />
      <ForecastKpiCard
        label="Primary: WAPE / MASE"
        value={`${wapeText} / ${m.mase ?? '—'}`}
        subtitle={`MAE ${m.mae ?? '—'} · RMSE ${m.rmse ?? '—'}`}
      />
      <ForecastKpiCard
        label="Interval Coverage / sMAPE"
        value={`${covText} / ${m.smape ?? '—'}%`}
        subtitle="Empirical 80% interval coverage"
      />
    </div>
  );
}

/** @param {number | undefined} weeks */
const weeksText = (weeks) => `${weeks ?? 0} ${weeks === 1 ? 'week' : 'weeks'}`;

/**
 * Too little history for a reliable forecast: shown instead of, or above, the chart (E2).
 * @param {{ children: import('react').ReactNode }} props
 */
function HistoryNotice({ children }) {
  return (
    <div
      role="status"
      className="space-y-1 rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm text-warning-strong"
    >
      <p className="font-semibold">Not enough history for a reliable forecast</p>
      {children}
    </div>
  );
}

/** @param {{ result: ForecastResponseDto }} props */
export function ForecastResultSection({ result }) {
  if (result.status === 'insufficient_history') {
    return (
      <HistoryNotice>
        <p>
          {`Not enough sales history to forecast ${result.product?.sku ?? 'this product'} (${weeksText(result.historyWeeks)}; at least ${MIN_HISTORY_WEEKS} needed). Reorders use the historical average instead.`}
        </p>
        <p>{`A reliable forecast needs at least ${RELIABLE_HISTORY_WEEKS} weeks of sales history.`}</p>
      </HistoryNotice>
    );
  }
  return (
    <div className="space-y-6">
      {/* G13: the API serves the last known forecast while ML is down, marked stale. */}
      {result.stale && (
        <p role="status" className="text-sm text-warning-strong">
          The forecasting service is unavailable: showing the last known forecast.
        </p>
      )}
      {result.status === 'low_history' && (
        <HistoryNotice>
          <p>
            {`Based on only ${weeksText(result.historyWeeks)} of history; treat this forecast with caution.`}
          </p>
          <p>
            {`A reliable forecast needs at least ${RELIABLE_HISTORY_WEEKS} weeks of sales history; this product has ${result.historyWeeks ?? 0}.`}
          </p>
        </HistoryNotice>
      )}
      <ForecastKpiCards result={result} />
      <ForecastChartCard result={result} />
      <div className="rounded-xl border border-border bg-card p-6">
        <h2 className="mb-3 text-lg font-semibold">Step-1 Feature Contributions</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(result.featureContributions || []).map((fc) => (
            <div
              key={fc.feature}
              className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm"
            >
              <div>
                <span className="font-mono text-xs font-semibold">{fc.feature}</span>
                <span className="ml-2 text-xs text-muted-foreground">val={fc.value}</span>
              </div>
              <span
                className={`font-semibold ${fc.contribution >= 0 ? 'text-success-strong' : 'text-danger-strong'}`}
              >
                {fc.contribution >= 0 ? `+${fc.contribution}` : fc.contribution}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
