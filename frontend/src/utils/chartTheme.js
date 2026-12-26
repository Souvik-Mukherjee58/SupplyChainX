// Purpose: Recharts colours as CSS-variable references to the design tokens, so charts follow light, dark and high contrast without re-rendering.
// @ts-check

/** Series colours (index.css --chart-1 … --chart-5). */
export const CHART_SERIES = {
  primary: 'var(--chart-1)',
  success: 'var(--chart-2)',
  warning: 'var(--chart-3)',
  danger: 'var(--chart-4)',
  neutral: 'var(--chart-5)',
};

/** Props for <CartesianGrid>. */
export const GRID_PROPS = { strokeDasharray: '3 3', stroke: 'var(--chart-grid)' };

/** Props for <XAxis> and <YAxis>: axis line, tick lines and tick labels. */
export const AXIS_PROPS = {
  stroke: 'var(--chart-axis)',
  tick: { fill: 'var(--chart-axis)', fontSize: 12 },
};

const TOOLTIP_TEXT = { color: 'var(--popover-foreground)' };

/** Props for <Tooltip>: a popover-coloured box with readable label and values. */
export const TOOLTIP_PROPS = {
  contentStyle: {
    backgroundColor: 'var(--popover)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    color: 'var(--popover-foreground)',
  },
  labelStyle: TOOLTIP_TEXT,
  itemStyle: TOOLTIP_TEXT,
};

/** Hover highlight behind a bar group. */
export const BAR_CURSOR = { fill: 'var(--muted)', fillOpacity: 0.6 };

/** Hover guide line on line and area charts. */
export const LINE_CURSOR = { stroke: 'var(--chart-axis)', strokeDasharray: '3 3' };

/**
 * Value label above a point (charts with only a few points).
 * @type {{ position: 'top', fontSize: number, fill: string }}
 */
export const POINT_LABEL = { position: 'top', fontSize: 12, fill: 'var(--foreground)' };
