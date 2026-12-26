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
import {
  AXIS_PROPS,
  CHART_SERIES,
  GRID_PROPS,
  LINE_CURSOR,
  POINT_LABEL,
  TOOLTIP_PROPS,
} from '../utils/chartTheme.js';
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
    <div className="rounded-xl border border-border bg-card p-6">
      <h2 className="text-lg font-semibold">
        Weekly Forecast &amp; 80% Prediction Interval ({result.product?.sku})
      </h2>
      <p className="mb-4 mt-1 text-xs text-muted-foreground">
        Each point is the predicted total for the week starting on its date.
        {!hasBand &&
          rows.length > 0 &&
          ' The 80% interval is not shown: the forecast did not include a valid interval for every week.'}
      </p>
      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 20, right: 24, left: 0, bottom: 0 }}>
            <CartesianGrid {...GRID_PROPS} />
            <XAxis
              dataKey="date"
              {...AXIS_PROPS}
              padding={few ? { left: 40, right: 40 } : { left: 0, right: 0 }}
            />
            <YAxis allowDecimals {...AXIS_PROPS} />
            <Tooltip {...TOOLTIP_PROPS} cursor={LINE_CURSOR} labelFormatter={weekLabel} />
            {hasBand && (
              <Area
                type="linear"
                dataKey="interval"
                stroke="none"
                fill={CHART_SERIES.primary}
                fillOpacity={0.15}
                name="80% Interval"
                isAnimationActive={false}
              />
            )}
            <Line
              type={few ? 'linear' : 'monotone'}
              dataKey="predictedQty"
              stroke={CHART_SERIES.primary}
              strokeWidth={2}
              dot={{ r: 4 }}
              name="Predicted weekly total"
              label={few ? POINT_LABEL : false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
