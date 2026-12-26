# Design system: report (branch `build/design-tokens`)

Branched from `origin/main` at `8488573`. Frontend and docs only: no backend, API, schema, auth, tenancy, ML or business-rule change, no new dependency, and no test, assertion, threshold, coverage floor, mutation floor, e2e or k6 budget loosened. CI config is untouched.

- Tokens and contrast: [tokens.md](tokens.md)
- High contrast: [high-contrast.md](high-contrast.md)
- Decisions: [decisions.md](decisions.md) (DS-D1 to DS-D14)
- Evidence: `docs/evidence/design-system/`

## What changed

- **DS1, tokens:** the semantic CSS variables in `frontend/src/index.css` hold the Slate + Indigo + Emerald palette for light (`:root`) and dark (`:root.dark`). `@theme inline` exposes them to Tailwind (`bg-card`, `text-muted-foreground`, `border-border`, `bg-success-soft`, …), and the `dark` custom variant is kept. Palette values the brief gives are used as given for fills, borders, icons, focus and charts. `-strong` and `-solid` companions cover text and solid buttons where a palette value is below AA (DS-D2). An `info` tone serves open and in-progress statuses (DS-D3), and `--field` is the input background (DS-D4).
- **DS2, theme preference:** Light / Dark / System, plus a separate high-contrast switch, in a compact top-bar control (`ThemeControls.jsx`) that replaces the old toggle.
- **DS3, high contrast:** token overrides for light and dark, underlined content links, and legible disabled controls.
- **DS4, migration:** all 38 files that used colour classes now use token classes, migrated in 8 batches. After each batch, lint, typecheck and the full frontend tests ran before the commit.
- **DS5, charts:** Recharts colours come from the tokens through CSS variables (`src/utils/chartTheme.js`), so charts follow every theme without re-rendering. Series meaning, data and calculations are unchanged.
- **DS6:** sweep, local verification, screenshots and an axe contrast scan.

## Files

**Created:**

- `frontend/src/context/themePreference.js`: preference rules
- `frontend/src/components/ThemeControls.jsx`
- `frontend/src/utils/chartTheme.js`
- Tests: `frontend/tests/unit/design-tokens-contrast.test.js`, `themePreference.test.js`, `theme-boot-script.test.js`, `theme-provider.test.jsx`, `chart-theme.test.js`
- Screenshot tooling: `frontend/e2e/screenshots/design-system.screens.js`, `frontend/playwright.screenshots.config.js`
- `docs/design-system/` (this report, tokens, high contrast, decisions) and `docs/evidence/design-system/`

**Modified:**

- `frontend/src/index.css` and `frontend/index.html` (boot script, body classes)
- `ThemeContext.jsx` and `context/hooks.js` (context type)
- The 38 component and page files that used colour classes
- `frontend/stryker.config.mjs`: the theme module was added to the mutation scope, which widens the gate (DS-D8)
- `frontend/tests/SparseData.test.jsx`: two class names renamed one-for-one (DS-D11)

## Migration counts (`frontend/src`)

| Measure                                                             |                                          Before |                                   After |
| ------------------------------------------------------------------- | ----------------------------------------------: | --------------------------------------: |
| Raw colour classes (slate, sky, rose, emerald, amber, white, black) |                               800 (in 38 files) |                                       0 |
| `dark:` variants                                                    |                                             336 |                                       0 |
| Hex colours outside `index.css`                                     | 5 (Recharts) + 1 (focus outline in `index.css`) |                                       0 |
| Semantic token classes                                              |                                               0 | 529 (in 39 files, with `ThemeControls`) |

The total fell because each light class plus `dark:` twin became a single token class. Spacing, typography and layout classes are unchanged.

**Remaining raw colour classes:** none. The only colour literals left are the token definitions in `index.css`, plus `border-t-transparent` on the loading spinner, which is a transparency trick rather than a colour choice.

## Theme preference, system detection and flicker prevention

- **Preference.** `scx-theme` holds `light`, `dark` or `system`; the key is the one the old toggle used.
  - Stored `light` and `dark` from the old toggle keep their meaning.
  - Nothing stored, or an invalid value, means `system`, so new users follow the OS.
  - The value is written only when the user picks one (DS-D10).
- **High contrast.** It is a separate boolean, stored in `scx-contrast` as `high` or `normal`.
- **System mode.** It reads `matchMedia('(prefers-color-scheme: dark)')` and listens for its `change` event. The provider removes the listener on unmount.
- **Missing or failing browser features.** Every `localStorage` and `matchMedia` access goes through one `safely(read, fallback)` helper.
  - Storage that is blocked or throws means `system` and normal contrast.
  - Choices still apply for the session.
  - A browser without `matchMedia` shows light.
- **Flicker prevention.** A small inline script (`<script id="theme-boot">`) runs in `frontend/index.html` before the app bundle.
  - It reads both keys inside `try`/`catch`, resolves `system` the same way, and sets the `dark` class and `data-contrast="high"` on `<html>` before first paint.
  - The provider then applies the same state; `body` already takes its colours from the tokens.
- **Controls.** The selector is a `role="group"` of three buttons with `aria-pressed` ("Light mode", "Dark mode", "System theme"). The contrast control is a `role="switch"` button named "High contrast". All are native buttons, so Tab, Enter and Space work (DS-D9).

## High contrast

`data-contrast="high"` combines with light and dark through `:root:not(.dark)[data-contrast='high']` and `:root.dark[data-contrast='high']`.

- **Text.** Body text reaches 20:1, and secondary text 10–13:1.
- **Borders and inputs.** Borders reach 4.8:1 (light) and 7.0:1 (dark); input outlines reach 10:1 or more.
- **Focus.** The focus ring is 3 px.
- **Status colours.** They are darker on light and brighter on dark, on lighter or deeper tints.
- **Indigo identity.** Indigo stays for buttons, links and active navigation.
- **Two extra rules.** Content links are underlined, and disabled controls keep 70% opacity.

Details are in [high-contrast.md](high-contrast.md).

## Contrast ratios (main pairs)

All pairs are asserted by `design-tokens-contrast.test.js`. The full table is in [tokens.md](tokens.md#contrast).

| Pair                                  | Light |  Dark | Light + HC | Dark + HC |
| ------------------------------------- | ----: | ----: | ---------: | --------: |
| `foreground` on `background`          | 17.06 | 17.06 |      20.17 |     20.17 |
| `foreground` on `card`                | 17.85 | 13.98 |      20.17 |     17.85 |
| `muted-foreground` on `card`          |  4.76 |  5.71 |      10.35 |     12.02 |
| `primary-strong` (links) on `card`    |  7.90 |  7.34 |       9.93 |     11.97 |
| White on `primary-solid` (buttons)    |  6.29 |  6.29 |       9.93 |      7.90 |
| `success-strong` on `success-soft`    |  4.84 |  6.08 |       7.29 |      9.94 |
| `warning-strong` on `warning-soft`    |  4.51 |  6.91 |       6.84 |     10.39 |
| `danger-strong` on `danger-soft`      |  5.24 |  4.59 |       7.30 |      8.27 |
| `info-strong` on `info-soft`          |  5.17 |  6.83 |       7.09 |     10.46 |
| White on `danger-solid`               |  4.70 |  4.70 |       6.29 |      6.29 |
| Small warning text `#B45309` on white |  5.02 |     — |          — |         — |

Data-table headers use `bg-muted/50`: `muted-foreground` there is 4.55:1 (light) and 4.76:1 (dark).

## Tests, build and CI

**Local results (Windows, this machine):**

| Check                                                                           | Result                                                                                             |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Frontend tests (`vitest run --coverage`)                                        | 45 files, 411 tests pass (was 44 / 407 before DS2); lines 96.52%, branches 91.89% (floors 95 / 90) |
| Mutation, `themePreference.js` (Stryker)                                        | 75 mutants, 75 killed (100%; floor 90)                                                             |
| Lint, format, typecheck, knip, jscpd, purpose, docs, circular and shared checks | all pass                                                                                           |
| 250-line limit                                                                  | largest frontend file 248 lines (`SuppliersPage.jsx`, unchanged length)                            |
| Build and bundle budget                                                         | pass; first-load JS 298,896 B gzip; CSS 26.7 kB (6.1 kB gzip)                                      |
| E2E (Playwright, 10 specs, including their axe serious and critical checks)     | 10 passed (`e2e-local-run.txt`)                                                                    |
| Axe `color-contrast` scan, 6 views × 4 modes                                    | 0 violations in all 24 (`axe-color-contrast.json`)                                                 |

**CI:** run [51912848270](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51912848270) on `7e2d6a2` (all DS commits): **all 16 jobs passed** on the first attempt, with no re-runs. The jobs were:

- `lint-typecheck-audit`, `frontend-tests`, `frontend-mutation` and `e2e`
- `backend-tests`, `backend-redis-integration`, `backend-mutation` and `ml-tests`
- `ml-mutation`, `prometheus-rules`, `chaos` and `backup-restore-drill`
- `concurrency-10x`, `docker-build`, `compose-smoke` and `k6-smoke` (strict)

The frontend mutation score is 94.52% over the full scope (floor 90%); `themePreference.js` scored 100% (75 of 75 killed). The push was delayed by the network outage in DS-D14: the commits were made locally in order and pushed together when the connection returned.

## Screenshots

In `docs/evidence/design-system/`, each view in four modes: `-light`, `-dark`, `-light-hc` and `-dark-hc`.

| View                                                      | Files                 |
| --------------------------------------------------------- | --------------------- |
| Login                                                     | `login-*.png`         |
| Dashboard (KPI cards, filters, spend chart)               | `dashboard-*.png`     |
| Inventory list (low-stock badge)                          | `inventory-*.png`     |
| Form dialog (Record Stock Movement)                       | `form-dialog-*.png`   |
| Chart page (demand forecast with interval)                | `chart-*.png`         |
| Status badges (requisitions: converted, submitted, draft) | `status-badges-*.png` |

Each one was opened and checked. There was no invisible text, no low-contrast element and no broken layout, so no fix was needed after the screenshots.

The sidebar narrows on the inventory page because the table is wide. That behaviour predates this change and is the same in every mode.

## Decisions

DS-D1 to DS-D14, in [decisions.md](decisions.md). The main ones:

- AA companions for palette values that fail as text (DS-D2).
- An `info` tone for open statuses (DS-D3).
- The theme module added to the mutation scope (DS-D8).
- Two colour assertions renamed, not weakened (DS-D11).
- Status colours follow the brief's meanings, including `LOW_STOCK` and "delayed" moving from rose to warning (DS-D12).

## Known limitations

- **Default borders are below 3:1.** In the default (non-high-contrast) themes, `border` and `input` stay at the previous slate-200 / slate-300 look (1.2–2.4:1). They are decorative there, and high contrast raises them above 3:1.
- **Dark primary button.** It uses `#4F46E5` rather than the palette's `#6366F1`, because white text on `#6366F1` is 4.47:1 (DS-D2).
- **`muted-foreground` on `muted`** is below AA (4.34:1 / 4.04:1), so that pairing is not used.
- **Theme changes are not animated**, by design.
- **Native controls follow the browser.** The browser draws the native `<select>` dropdown lists and date pickers; `color-scheme` is set per theme, so they follow light and dark, but high contrast does not restyle them.
