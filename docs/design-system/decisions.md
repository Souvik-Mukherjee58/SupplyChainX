# Design system: decisions made without the owner

Each decision was needed to finish the task unattended. Numbered DS-D1 onwards.

## DS-D1: branch upstream removed

`build/design-tokens` was created from `origin/main` and its upstream was unset immediately, so a bare `git push` can never target `main`. Every push names `origin build/design-tokens`.

## DS-D2: palette kept for fills; AA companions for text and solid buttons

Several palette values fail WCAG AA as small text or with white text on them: `#059669` on white 3.77:1, `#D97706` on white 3.19:1, `#E11D48` on its soft tint 4.28:1, white on dark primary `#6366F1` 4.47:1 (and 2.92:1 on its hover `#818CF8`; `#0F172A` on `#6366F1` is 4.00:1).

- The palette values are kept exactly for `--primary`, `--primary-hover`, `--success`, `--warning`, `--danger` and the surface, text and border tokens. They are used for fills, borders, icons, focus and charts.
- Text uses `--X-strong` tokens (light `#4338CA`, `#047857`, `#B45309`, `#BE123C`; dark `#A5B4FC` and the palette values, which pass on dark surfaces). `#B45309` is the darker amber the brief suggested.
- Solid buttons use `--X-solid` with white text: `#4F46E5` / hover `#4338CA` for primary in both themes (6.29:1 and 7.90:1), `#E11D48` / `#BE123C` for destructive, `#047857` / `#065F46` for success. In dark mode the primary button is therefore one step deeper than the palette's `#6366F1`; the palette's dark primary still drives the focus ring (as `#818CF8`), active-nav accents and charts.

## DS-D3: an `info` tone for open / in-progress statuses

`OPEN` and `CONVERTED_TO_PO` badges were sky. Sky becomes indigo for actions, but the brief forbids primary for an operational status, and the three status colours already mean done, attention and failure. These two statuses get a separate neutral-blue `info` tone (`--info`, `--info-strong`, `--info-soft`, sky values), so they stay distinct from drafts and from indigo actions.

## DS-D4: `--field` token for input backgrounds

The brief's list has `--input` (used here, as in shadcn, for input borders) but no input background. Inputs were white in light and slate-950 in dark, darker than their card. A `--field` token (`#FFFFFF` / `#0F172A`) keeps that look. Toolbar selects that sat on the page (`bg-white dark:bg-slate-900`) map to `bg-card`, as before.

## DS-D5: `--input` dark value raised one step

Old input borders were slate-700 in dark, the same colour as card borders, so inputs were hard to see on a slate-800 card. `--input` dark is slate-600 `#475569`. Light stays slate-300.

## DS-D6: high-contrast tokens written with the base tokens

The four token blocks (light, dark, and their high-contrast variants) were written together in DS1 so the contrast test could check every combination from the start. DS3 adds the documentation and the screenshots; the CSS for DS3 is in the DS1 commit.

## DS-D7: a contrast test reads the tokens from `index.css`

`frontend/tests/unit/design-tokens-contrast.test.js` parses the four blocks and asserts every text/surface pair (AA, 7:1 body text in high contrast, 3:1 focus ring, 3:1 borders and input outlines in high contrast). It found one failing pair while being written (high-contrast light warning fill with dark text, 3.55:1), fixed by using white text on that fill.

## DS-D8: theme logic in a pure module, added to the mutation scope

The preference rules live in `frontend/src/context/themePreference.js`, separate from the React provider, so they can be unit-tested and mutation-tested. Stryker's `mutate` list covered only `src/api` and `src/hooks`; `src/context/themePreference.js` was added to it (this widens the mutation gate, it does not loosen it). Local run: 75 mutants, 75 killed. A first version scored 89.4%: its existence checks inside `try` blocks were redundant (any missing storage or `matchMedia` already threw into the `catch`), so the module now uses one `safely(read, fallback)` helper instead of checks that no test could distinguish.

## DS-D9: theme selector is a group of pressed-state buttons

The selector is `role="group"` with three buttons carrying `aria-pressed` and the names "Light mode", "Dark mode", "System theme", and the contrast control is a `role="switch"` button named "High contrast". Native buttons give Tab, Enter and Space for free. It also keeps the existing `App.test.jsx` assertion (`getByRole('button', { name: /Dark Mode/i })`, then the `dark` class) passing unchanged.

## DS-D10: the stored theme is written only when the user picks one

The old provider wrote `scx-theme` on every render. The new one writes only on an explicit choice, so a new user who never touches the selector keeps following the OS (nothing stored means `system`). Contrast is stored as `high` or `normal` in `scx-contrast`.

## DS-D11: two colour-class assertions renamed, not weakened

The brief said no test asserts on colour classes. One does: `frontend/tests/SparseData.test.jsx` checks that a positive feature contribution is drawn in the success colour (`text-emerald-600`) and a negative one in the danger colour (`text-rose-600`). The rule it protects (sign → success or danger) is unchanged; only the class names changed. The two assertions now name `text-success-strong` and `text-danger-strong`, one-for-one, so they are exactly as strict as before. No other test or e2e spec names a colour class.

## DS-D12: status colours follow the brief's meanings, including statuses that had none

The brief defines success = completed or healthy, warning = low stock, pending or delayed, danger = critical, error or destructive. Two existing badges disagreed and were moved: `LOW_STOCK` (was rose) and the shipment "DELAYED" flag (was rose) are now warning. Several statuses had no entry in `StatusBadge` and fell back to grey; they now get the tone their meaning calls for: `DELIVERED` and `REPLAYED` success; `DELAYED`, `PENDING` and anomaly severity `WARNING` warning; anomaly severity `CRITICAL` danger; `IN_TRANSIT` and `OUT_FOR_DELIVERY` info. `LABEL_CREATED`, `DRAFT` and `CLOSED` stay neutral. This changes only colours; labels, logic and data are unchanged. `CANCELLED` keeps its line-through and uses `text-foreground` on `bg-muted`, because muted text on muted is below AA (4.34:1).

## DS-D13: screenshots come from a script outside the e2e suite

The screenshots use the existing Playwright setup and helpers, but the script is `frontend/e2e/screenshots/design-system.screens.js` with its own config, `frontend/playwright.screenshots.config.js`. The `.screens.js` suffix keeps it out of the default e2e match, so CI does not rewrite evidence files or get slower. It seeds one org through the API, captures six views in four modes (the brief's three plus dark + high contrast), and runs an axe `color-contrast` scan on each view (`axe-color-contrast.json`).

## DS-D14: GitHub unreachable during the run

From the first push onwards, `github.com` did not resolve: DNS failed and connections to port 443 timed out. Every step was committed locally in order, and all gates were run locally, including the e2e suite, which CI also runs. The pushes and the CI run happen when the connection returns; the report states which results come from CI and which are local only.
