// Purpose: The weekly demand forecast chart: predicted weekly totals with the 80% interval, drawn whole or not at all, readable with only one or two weeks (overnight-7 E2).
// @ts-check
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { forecastChartData } from '../utils/forecastChartData.js';

/** @typedef {import('../types/operations.js').ForecastResponseDto} ForecastResponseDto */

/** Up to this many weeks, each point is labelled with its value. */
const LABELLED_WEEKS = 4;

/** @param {unknown} date */
const weekLabel = (date) => `Week of ${String(date)}`;

/** @param {{ result: ForecastResponseDto }} props */
export function ForecastChartCard({ result }) {
  const { rows, hasBand } = forecastChartData(result.forecast);
  const few = rows.length <= LABELLED_WEEKS;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-lg font-semibold">
        Weekly Forecast &amp; 80% Prediction Interval ({result.product?.sku})
      </h2>
      <p className="mb-4 mt-1 text-xs text-slate-500 dark:text-slate-400">
        Each point is the predicted total for the week starting on its date.
        {!hasBand &&
          rows.length > 0 &&
          ' The 80% interval is not shown: the forecast did not include a valid interval for every week.'}
      </p>
      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 20, right: 24, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
            <XAxis dataKey="date" padding={few ? { left: 40, right: 40 } : { left: 0, right: 0 }} />
            <YAxis allowDecimals />
            <Tooltip labelFormatter={weekLabel} />
            {hasBand && (
              <Area
                type="linear"
                dataKey="interval"
                stroke="none"
                fill="#38bdf8"
                fillOpacity={0.2}
                name="80% Interval"
                isAnimationActive={false}
              />
            )}
            <Line
              type={few ? 'linear' : 'monotone'}
              dataKey="predictedQty"
              stroke="#0284c7"
              strokeWidth={2}
              dot={{ r: 4 }}
              name="Predicted weekly total"
              label={few ? { position: 'top', fontSize: 12 } : false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
