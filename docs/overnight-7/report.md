# Overnight 7: report (branch `build/empty-data-and-forecast`)

Branched from `origin/main` at `8488573`. Decisions made without the owner: [decisions.md](decisions.md) (D1–D11). Evidence: `docs/evidence/overnight-7/`.

| Item                                                       | Status                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------- |
| E1: rates with nothing to measure show N/A, not 0%         | Fixed                                                                  |
| E2: a forecast without enough history says so              | Fixed                                                                  |
| E3: learned calendar does not dominate low-history tenants | Fixed (all three acceptance checks met; two costs and one limit below) |

## Commits

- `8df04ee` E1: `ratio()` returns null on an empty denominator; KPI cards and CSV show N/A.
- `525589a` E2: history notice, weekly chart, band drawn whole or not at all.
- `7d81cf6` E3: calendar shrinkage for low-history series (ADR-053), backtest views, model card.
- `a385929` Screenshots after E3, raw ML responses, local gate evidence; fixes the evidence-file formatting that failed CI (D11).

## E1: rates with nothing to measure

**Cause.** `ratio(num, den)` returned 0 when `den` was 0. Its four callers (all in the analytics overview) are `stockoutRate`, `fulfilmentRate` (and alias `fillRate`), `onTimeDeliveryRate` and `inventoryTurnover`. None of them is truly 0 with an empty denominator, so all four now return null (D1).

**Change.**

- `ratio()` returns null when `den` is 0.
- The KPI cards show N/A for null, as Forecast Accuracy already did. Inventory Turnover shows N/A too.
- The CSV export writes `N/A`, as it already did for forecast accuracy.
- No chart plots these rates.

**API change.** The analytics overview's rate fields can now be `null` (previously `0`) when there is nothing to measure. Field names are unchanged, and this matches the existing `forecastAccuracyRate` and `deliveryDelayAccuracyRate`. `docs/openapi.json` does not declare this response body, so it is unchanged. The frontend `AnalyticsKpisDto` type now declares the rates as `number | null` (D2).

**Tests (failing output recorded first).**

- `backend/tests/integration/overnight7/e1-empty-rates.test.js`:
  - `ratio` edge cases;
  - an empty org has null rates;
  - one late delivery out of one is a real 0;
  - the CSV export writes N/A.
  - Before the fix: 3 of 4 failed (`E1-before.txt`).
- `frontend/tests/unit/kpi-not-measurable.test.jsx`: null gives N/A; a real 0 gives 0%. Before the fix: the card read `null` (`E1-frontend-before.txt`).

**Screenshots.** `dashboard-no-deliveries-{light,dark}.png`:

- Fulfilment Rate and Shipment On-Time show N/A, next to "No deliveries".
- Stockout Rate stays a real 0%, because the org has stock positions and none is out.
- The `before-` versions show 0% for both.

## E2: a forecast without enough history

**Reproduction.** Product with 7 full weeks at 3 a week, 14-day horizon, as of 2026-12-26. The raw ML response is in `E2-ml-raw-response.json` (made with the pre-E3 code):

| Week       | predictedQty | lowerBound | upperBound |
| ---------- | -----------: | ---------: | ---------: |
| 2026-12-21 |         0.01 |        0.0 |       2.83 |
| 2026-12-28 |          0.0 |        0.0 |       3.99 |

Status is `low_history` with `historyWeeks` 7, and `week_of_year` contributes −2.148. The backend passes the points through unchanged (`E2-forecast-response-before.json`).

**Why the band stopped early.** Every point has valid bounds, and the rendered band path spans the whole axis. Recharts draws an Area through a clip rectangle that grows from left to right over about 1.5 s, and restarts it whenever the chart re-lays out. A capture taken during that animation shows a partial band, or none: `before-forecast-low-history-light.png` shows no band at all for that reason (D3).

**Fix.**

- **Animation.** The forecast chart no longer animates, so the band is always drawn whole.
- **Strict mapping** (`src/utils/forecastChartData.js`): a week whose bounds are missing, non-numeric, out of order, or that do not contain the prediction has no interval. If any plotted week lacks one, no band is drawn and a caption says why.
- **Low and insufficient history.** A bordered notice reads "Not enough history for a reliable forecast", with weeks held and weeks needed (2 to forecast at all, 8 for a reliable forecast; D4).
  - For insufficient history it replaces the chart.
  - For low history it sits above the KPI cards and the chart.
  - The existing sentences are kept word for word (D5).
- **Chart labels.** The title is now "Weekly Forecast" (it wrongly said Daily), with the caption "Each point is the predicted total for the week starting on its date" (D6).
  - Every week has a dot, and the tooltip label reads "Week of …".
  - With up to 4 weeks, each point is labelled with its value and the x axis is padded, so 1–2 points read clearly.

**Tests (failing output recorded first, `E2-frontend-before.txt`).**

- `tests/unit/forecast-chart-data.test.js`:
  - the band with valid bounds;
  - eight kinds of missing or invalid bound, each giving no band;
  - weeks without a prediction;
  - an empty forecast;
  - thresholds equal to the ML service's.
- `tests/unit/forecast-history-states.test.jsx`: the ok, low-history (including 1 week) and insufficient-history states, and the partial-interval caption.
- The existing forecast e2e spec still passes.

**Screenshots.** `forecast-low-history-{light,dark}.png`, taken after E3.

## E3: the learned calendar and low-history tenants

**Measured first** (`E3-before.json`, `scripts/calendar_eval.py` on the committed G1 sample). The existing backtest only scores series with at least 26 weeks of history, and its held-out window has no weeks 50–53. Two views were added: December 2010 (weeks 50–53) and histories cut to 4, 7, 12 or 20 weeks (D7). The "before" run reproduces the registry's recorded held-out numbers.

**Method** (ADR-053, D8). Each model step is blended toward a calendar-neutral prediction (the same row averaged over all 52 calendar weeks), by `min(1, H/26)`, where H is the tenant's own history in weeks. The ramp was chosen on the tuning window only: 0→52, 8→52 and 0→39 worsened tuning WAPE in the fast stratum, or tuning bias; 0→26 passed, and beat a hard cut-off at 26 weeks. Held-out data was not used to choose.

**Held-out, per stratum, WAPE / bias:**

| Stratum      | Before           | After            |
| ------------ | ---------------- | ---------------- |
| slow         | 0.8283 / −0.4940 | 0.8283 / −0.4940 |
| medium       | 0.7018 / −0.2381 | 0.7018 / −0.2381 |
| fast         | 0.5387 / −0.2124 | 0.5387 / −0.2124 |
| intermittent | 0.7385 / −0.3708 | 0.7385 / −0.3708 |
| all          | 0.5927 / −0.2434 | 0.5927 / −0.2434 |

**Weeks 50–53, full histories:** 0.8233 / 0.0184 before and after.

**Low history, pooled, WAPE / bias:**

| History  | Held-out before  | Held-out after   | Weeks 50–53 before | Weeks 50–53 after |
| -------- | ---------------- | ---------------- | ------------------ | ----------------- |
| 4 weeks  | 0.6067 / −0.2584 | 0.6152 / −0.3130 | 0.7967 / 0.0736    | 2.1480 / 1.8482   |
| 7 weeks  | 0.6002 / −0.2914 | 0.6098 / −0.3415 | 0.6949 / −0.0693   | 1.6963 / 1.3242   |
| 12 weeks | 0.5965 / −0.3205 | 0.6039 / −0.3565 | 0.6911 / −0.1100   | 1.3424 / 0.8819   |
| 20 weeks | 0.6005 / −0.3028 | 0.6019 / −0.3191 | 0.7730 / −0.0528   | 0.9871 / 0.3269   |

**Acceptance.**

1. **The week-52 case no longer collapses.** The reproduced product now forecasts 1.67 and 1.78 (total 3.45) instead of 0.01 and 0 (`E3-ml-raw-response-after.json`). The `week_of_year` contribution shown falls from −2.148 to −0.578.
2. **Held-out WAPE is no worse in any stratum:** it is unchanged.
3. **Bias is no worse overall:** it is unchanged.

**Costs and limit, reported rather than hidden (D9).**

- **UCI's own SKUs.** For them UCI's calendar is the real one, so their short-history forecasts get worse: the low-history rows above, most of all in December. The benefit is for tenants whose calendar is not UCI's, which this dataset cannot measure.
- **Series with 26 weeks or more.** They still get UCI's calendar in full, whatever their own history shows: a flat 60-week tenant is still forecast near 0 for week 52. The model has no own-seasonality (52-week lag) feature; fixing this needs a new feature and retraining.

**Tests.** `ml-service/tests/test_calendar_shrinkage.py`:

- a 7-week series in week 52 forecasts at least 1 per week (0.01 before);
- the explanation shows the calendar contribution scaled by H/26;
- a 60-week series whose own history has a week-52 dip keeps the full calendar effect, forecasting below half the neutral value;
- the weight ramp, the neutral rows and the blend.

Before the change: 4 failed (`E3-tests-before.txt`, run against the restored old forecast code; D10). After: these plus the G1 held-out, reorder-policy and lead-time tests pass (`E3-tests-after.txt`).

**Model card.** `ml-service/docs/model_cards/demand_forecast_calendar.md` has the before and after numbers. The card generator and `demand_forecast.md` link to it.

**H1.** The service-level reorder tests pass unchanged: backend `reorder-service-level` and the other `reorder-*` tests in the full backend run, and ML `test_lead_time_quantile` and `test_reorder_policy_heldout`. The lead-time quantile uses the shrunk path for series under 26 weeks: the same correction, applied over the protection period.

## Local gates (Windows)

| Check                                                                                  | Result                                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| lint, typecheck, layer-check, circular-check, knip, dup, format, purpose, docs, shared | all pass                                                                 |
| Backend `vitest run --coverage`                                                        | 169 files, 1118 tests pass; floors met                                   |
| Frontend `vitest run --coverage`                                                       | 43 files, 386 tests pass; lines 96.34%, branches 91.39% (floors 95 / 90) |
| ML `pytest --cov=app`                                                                  | 242 tests pass, coverage 98.66% (floor 97); ruff and mypy clean          |
| E2E (Playwright, 10 specs)                                                             | 10 passed (`e2e-local-run.txt`)                                          |
| 250-line limit                                                                         | largest frontend file 248 lines (unchanged); `demand_forecast.py` 249    |

## CI

**Final run:** [51939703280](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51939703280) on `8d4ae7f` (all E1–E3 code): **all 16 jobs passed**, with no re-runs.

| Job                       | Result  |
| ------------------------- | ------- |
| lint-typecheck-audit      | success |
| frontend-tests            | success |
| frontend-mutation         | success |
| e2e                       | success |
| backend-tests             | success |
| backend-redis-integration | success |
| backend-mutation          | success |
| ml-tests                  | success |
| ml-mutation               | success |
| prometheus-rules          | success |
| chaos                     | success |
| backup-restore-drill      | success |
| concurrency-10x           | success |
| docker-build              | success |
| compose-smoke             | success |
| k6-smoke                  | success |

**Earlier failed runs** (D11): three runs failed only `lint-typecheck-audit`, and every job after it was skipped. No run failed and then passed on a re-run without a code change.

- 51923197525 (`525589a`) and 51937683012 (`7d81cf6`): an evidence JSON file held a traceback, and new docs were unformatted.
- 51939077176 (`a385929`): the model-card generator was over 250 lines.

Each was fixed in the code or docs; no gate was changed.

The run on the commit that added this section, `22a8f90` (51941479711), passed.

## Merge of main (design tokens)

`origin/main` (`c21c730`, PR #11) was merged into this branch with a merge commit (D12): no rebase and no force-push.

- **Conflict:** only `ForecastResultSection.jsx`. The E2 code was kept and the history notice moved to main's warning tokens. `DashboardWidgets.jsx` merged cleanly with E1's N/A logic intact.
- **Converted:** `ForecastChart.jsx` now uses the card tokens and `chartTheme.js` (grid, axes, tooltip, cursor, `CHART_SERIES.primary`). The new `POINT_LABEL` helper colours the value labels with `--foreground`.
- **Check:** `chart-theme.test.js` now scans all of `frontend/src` and finds zero raw colour classes and zero `dark:` variants. It failed first on `ForecastChart.jsx` (`M-tokens-before.txt`) and passes now (`M-tokens-after.txt`).
- **E1/E2 behaviour:** unchanged. Every E1/E2 test passes unmodified, and the merged screenshots show the N/A cards, the history notice, and the whole band with labelled points.
- **Screenshots:** `merged-dashboard-no-deliveries-*.png` and `merged-forecast-low-history-*.png`, each in `light`, `dark`, `light-hc` and `dark-hc`. The axe colour-contrast scan finds no violations (`merged-axe-color-contrast.json`).

| Local gate after the merge                                                         | Result                                                                   |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| lint, format, typecheck, circular, layer, docs, shared, knip, dup, purpose, bundle | all pass                                                                 |
| Backend tests                                                                      | 169 files, 1118 tests pass (`M-backend-full-run.txt`)                    |
| Frontend `vitest run --coverage`                                                   | 48 files, 432 tests pass; lines 96.56%, branches 91.78% (floors 95 / 90) |
| ML `pytest --cov=app --cov-fail-under=97`                                          | 242 tests pass, coverage 98.66%                                          |
| E2E (Playwright, 10 specs)                                                         | 10 passed (`M-e2e-local-run.txt`)                                        |

**CI after the merge:** [51951225565](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51951225565) on `3613973` (the merge commit): **all 16 jobs passed**, with no re-runs. The jobs were lint-typecheck-audit, frontend-tests, frontend-mutation, e2e, backend-tests, backend-redis-integration, backend-mutation, ml-tests, ml-mutation, prometheus-rules, chaos, backup-restore-drill, concurrency-10x, docker-build, compose-smoke and k6-smoke. The run on the report-only commit `22a8f90` (51941479711) also passed. The run on the commit that adds this paragraph (report text only) is not recorded here.

## Left open

- **E3 limit.** From 26 weeks of history, a tenant's forecast still uses UCI's calendar in full; a 52-week-lag (own-seasonality) feature and retraining would address it.
