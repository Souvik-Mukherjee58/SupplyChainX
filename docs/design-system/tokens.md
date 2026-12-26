# Design tokens

The frontend's colours come from one place: the CSS variables in [`frontend/src/index.css`](../../frontend/src/index.css). Tailwind v4 exposes them through `@theme inline`, so components write `bg-card`, `text-muted-foreground`, `border-border` and so on instead of raw palette classes such as `bg-white dark:bg-slate-900`.

Light values sit on `:root`. Dark values sit on `:root.dark`, and high contrast overrides sit on `:root:not(.dark)[data-contrast='high']` and `:root.dark[data-contrast='high']`. Because a token changes value with the theme, a component needs no `dark:` variant for colour.

## Naming

| Suffix           | Use                                                             | Example classes                                 |
| ---------------- | --------------------------------------------------------------- | ----------------------------------------------- |
| `--X`            | Fills, borders and icons (the palette value)                    | `border-danger/30`, `bg-primary`                |
| `--X-strong`     | Text on `background`, `card` and `--X-soft` (AA, 4.5:1 or more) | `text-danger-strong`, `text-primary-strong`     |
| `--X-soft`       | Badge and alert surfaces                                        | `bg-success-soft`                               |
| `--X-solid`      | Solid button fill (`-solid-hover` for hover)                    | `bg-primary-solid hover:bg-primary-solid-hover` |
| `--X-foreground` | Text on the matching solid fill                                 | `text-primary-foreground`                       |

Why a separate `-strong` and `-solid`: several palette values are not readable as small text. `#059669` on white is 3.77:1, `#D97706` on white is 3.19:1, and white on the dark primary `#6366F1` is 4.47:1. The palette values stay as given for fills, borders, icons, focus and charts; text and solid buttons use the AA-safe companions (decision DS-D2).

## Tokens

| Token                     | Light                                             | Dark                                              | Purpose                                                           |
| ------------------------- | ------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| `--background`            | `#F8FAFC`                                         | `#0F172A`                                         | Page background                                                   |
| `--foreground`            | `#0F172A`                                         | `#F8FAFC`                                         | Body text                                                         |
| `--card`                  | `#FFFFFF`                                         | `#1E293B`                                         | Cards, panels, sidebar, top bar, dialogs                          |
| `--card-foreground`       | `#0F172A`                                         | `#F8FAFC`                                         | Text on cards                                                     |
| `--popover`               | `#FFFFFF`                                         | `#1E293B`                                         | Dropdowns, notification panel, chart tooltips                     |
| `--popover-foreground`    | `#0F172A`                                         | `#F8FAFC`                                         | Text on popovers                                                  |
| `--primary`               | `#4F46E5`                                         | `#6366F1`                                         | Indigo identity: active-nav accents, spinner, chart series 1      |
| `--primary-hover`         | `#4338CA`                                         | `#818CF8`                                         | Hover of primary accents                                          |
| `--primary-strong`        | `#4338CA`                                         | `#A5B4FC`                                         | Links, active-nav text, brand wordmark                            |
| `--primary-soft`          | `#E0E7FF`                                         | `#292C65`                                         | Active-nav and unread-notification surface                        |
| `--primary-solid`         | `#4F46E5`                                         | `#4F46E5`                                         | Primary button fill                                               |
| `--primary-solid-hover`   | `#4338CA`                                         | `#4338CA`                                         | Primary button hover                                              |
| `--primary-foreground`    | `#FFFFFF`                                         | `#FFFFFF`                                         | Text on primary buttons                                           |
| `--muted`                 | `#F1F5F9`                                         | `#334155`                                         | Hover surfaces, neutral badges, skeletons                         |
| `--muted-foreground`      | `#64748B`                                         | `#94A3B8`                                         | Secondary text, labels, captions, table headers                   |
| `--accent`                | `#F1F5F9`                                         | `#334155`                                         | Hover surface of menu items (same as muted outside high contrast) |
| `--border`                | `#E2E8F0`                                         | `#334155`                                         | Card, table and divider borders                                   |
| `--input`                 | `#CBD5E1`                                         | `#475569`                                         | Input, select and outline-button borders                          |
| `--field`                 | `#FFFFFF`                                         | `#0F172A`                                         | Input and select background                                       |
| `--ring`                  | `#4F46E5`                                         | `#818CF8`                                         | Focus outline (`--focus-width`: 2px, 3px in high contrast)        |
| `--success`               | `#059669`                                         | `#34D399`                                         | Success fills, borders, icons                                     |
| `--success-strong`        | `#047857`                                         | `#34D399`                                         | Success text (received, approved, resolved, healthy)              |
| `--success-soft`          | `#D1FAE5`                                         | `#103F3B`                                         | Success badge and alert surface                                   |
| `--success-solid`         | `#047857`                                         | `#047857`                                         | Solid success button (`-hover` `#065F46`)                         |
| `--success-foreground`    | `#FFFFFF`                                         | `#FFFFFF`                                         | Text on solid success                                             |
| `--warning`               | `#D97706`                                         | `#FBBF24`                                         | Warning fills, borders, icons                                     |
| `--warning-strong`        | `#B45309`                                         | `#FBBF24`                                         | Warning text (low stock, pending, delayed)                        |
| `--warning-soft`          | `#FEF3C7`                                         | `#543021`                                         | Warning badge and alert surface                                   |
| `--warning-foreground`    | `#0F172A`                                         | `#0F172A`                                         | Text on a warning fill                                            |
| `--danger`                | `#E11D48`                                         | `#FB7185`                                         | Danger fills, borders, icons                                      |
| `--danger-strong`         | `#BE123C`                                         | `#FB7185`                                         | Error and destructive text                                        |
| `--danger-soft`           | `#FFE4E6`                                         | `#5E1C39`                                         | Error badge and alert surface                                     |
| `--danger-solid`          | `#E11D48`                                         | `#E11D48`                                         | Destructive button (`-hover` `#BE123C`)                           |
| `--danger-foreground`     | `#FFFFFF`                                         | `#FFFFFF`                                         | Text on destructive buttons                                       |
| `--info`                  | `#0284C7`                                         | `#38BDF8`                                         | Neutral in-progress status fill                                   |
| `--info-strong`           | `#0369A1`                                         | `#7DD3FC`                                         | Text for open / converted-to-PO statuses (DS-D3)                  |
| `--info-soft`             | `#E0F2FE`                                         | `#133D5A`                                         | Their badge surface                                               |
| `--overlay`               | slate-900 at 60%                                  | slate-950 at 70%                                  | Dialog backdrop                                                   |
| `--chart-1` … `--chart-5` | `#4F46E5` `#059669` `#D97706` `#E11D48` `#64748B` | `#818CF8` `#34D399` `#FBBF24` `#FB7185` `#94A3B8` | Chart series                                                      |
| `--chart-grid`            | `#E2E8F0`                                         | `#334155`                                         | Chart gridlines                                                   |
| `--chart-axis`            | `#64748B`                                         | `#94A3B8`                                         | Chart axis ticks and labels                                       |

The dark soft surfaces are the status colour mixed at 60% over the dark card (the old `-900/40` look), written as hex so their contrast can be checked.

High contrast values are in the two `[data-contrast='high']` blocks of `index.css`; how they are chosen is described in [high-contrast.md](high-contrast.md).

## Contrast

Every text pair below is asserted by [`frontend/tests/unit/design-tokens-contrast.test.js`](../../frontend/tests/unit/design-tokens-contrast.test.js), which reads the values from `index.css`: AA (4.5:1) everywhere, 7:1 for body text in high contrast, 3:1 for the focus ring, and 3:1 for borders and input outlines in high contrast.

| Text / surface                                | Light |  Dark | Light + HC | Dark + HC |
| --------------------------------------------- | ----: | ----: | ---------: | --------: |
| `foreground` on `background`                  | 17.06 | 17.06 |      20.17 |     20.17 |
| `foreground` on `card`                        | 17.85 | 13.98 |      20.17 |     17.85 |
| `muted-foreground` on `background`            |  4.55 |  6.96 |      10.35 |     13.59 |
| `muted-foreground` on `card`                  |  4.76 |  5.71 |      10.35 |     12.02 |
| `primary-strong` on `card`                    |  7.90 |  7.34 |       9.93 |     11.97 |
| `primary-strong` on `primary-soft`            |  6.41 |  6.41 |       8.88 |     10.72 |
| `primary-foreground` on `primary-solid`       |  6.29 |  6.29 |       9.93 |      7.90 |
| `primary-foreground` on `primary-solid-hover` |  7.90 |  7.90 |      11.42 |      9.93 |
| `success-strong` on `card`                    |  5.48 |  7.61 |       7.68 |     11.71 |
| `success-strong` on `success-soft`            |  4.84 |  6.08 |       7.29 |      9.94 |
| `warning-strong` on `card`                    |  5.02 |  8.76 |       7.09 |     12.38 |
| `warning-strong` on `warning-soft`            |  4.51 |  6.91 |       6.84 |     10.39 |
| `danger-strong` on `card`                     |  6.29 |  5.44 |       8.02 |      9.44 |
| `danger-strong` on `danger-soft`              |  5.24 |  4.59 |       7.30 |      8.27 |
| `info-strong` on `card`                       |  5.93 |  8.77 |       7.56 |     13.45 |
| `info-strong` on `info-soft`                  |  5.17 |  6.83 |       7.09 |     10.46 |
| `success-foreground` on `success-solid`       |  5.48 |  5.48 |       7.68 |      7.68 |
| `danger-foreground` on `danger-solid`         |  4.70 |  4.70 |       6.29 |      6.29 |
| `warning-foreground` on `warning`             |  5.60 | 10.69 |       5.02 |     12.38 |
| `ring` on `background` (non-text, 3:1)        |  6.01 |  5.98 |       9.93 |     13.52 |
| `border` on `card` (non-text)                 |  1.23 |  1.41 |       4.76 |      6.96 |
| `input` on `field` (non-text)                 |  1.48 |  2.36 |      10.35 |     13.59 |
| `muted-foreground` on `muted` (not used)      |  4.34 |  4.04 |       9.45 |      9.85 |

Rules that follow from the table:

- Do not put `text-muted-foreground` on `bg-muted`: it is below AA outside high contrast. Neutral badges use `text-foreground` on `bg-muted`.
- The default `border` and `input` are decorative in the default themes (unchanged from the previous slate-200 / slate-300 look). High contrast raises them above 3:1.

## Old class to token mapping

Applied file by file in DS4; each pair of a light class and its `dark:` twin becomes one token class.

| Old classes                                                                    | Token class                                                             |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `bg-slate-50 dark:bg-slate-950` (page)                                         | `bg-background`                                                         |
| `bg-white dark:bg-slate-900` (cards, sidebar, dialogs)                         | `bg-card`                                                               |
| inputs: `bg-white` or none, with `dark:bg-slate-950`                           | `bg-field`                                                              |
| toolbar selects: `bg-white dark:bg-slate-900`                                  | `bg-card` (as before, one step above the page)                          |
| `border-slate-200 dark:border-slate-800`, `divide-slate-200 …`                 | `border-border`, `divide-border`                                        |
| `border-slate-300 dark:border-slate-700` (controls)                            | `border-input`                                                          |
| `text-slate-900/800/700 dark:text-slate-100/200`                               | `text-foreground`                                                       |
| `text-slate-600/500/400 dark:text-slate-400/300`                               | `text-muted-foreground`                                                 |
| `bg-slate-100 dark:bg-slate-800`, `hover:bg-slate-100 dark:hover:bg-slate-800` | `bg-muted`, `hover:bg-accent`                                           |
| `bg-sky-700 hover:bg-sky-800 text-white` (buttons)                             | `bg-primary-solid hover:bg-primary-solid-hover text-primary-foreground` |
| `text-sky-700 dark:text-sky-400` (links, wordmark)                             | `text-primary-strong`                                                   |
| `bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300` (active nav)     | `bg-primary-soft text-primary-strong`                                   |
| `border-sky-500` (spinner)                                                     | `border-primary`                                                        |
| `text-rose-600/700` (errors)                                                   | `text-danger-strong`                                                    |
| `bg-rose-50 border-rose-200/300 text-rose-700/800` + dark twins (error alerts) | `bg-danger-soft border-danger/30 text-danger-strong`                    |
| `bg-rose-600 hover:bg-rose-700 text-white`                                     | `bg-danger-solid hover:bg-danger-solid-hover text-danger-foreground`    |
| emerald badge, alert and text classes                                          | `bg-success-soft`, `border-success/30`, `text-success-strong`           |
| amber badge, alert and text classes                                            | `bg-warning-soft`, `border-warning/30`, `text-warning-strong`           |
| `bg-emerald-600 hover:bg-emerald-700 text-white`                               | `bg-success-solid hover:bg-success-solid-hover text-success-foreground` |
| sky status badges (`OPEN`, `CONVERTED_TO_PO`)                                  | `bg-info-soft text-info-strong`                                         |
| `bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900` (logout)       | `bg-foreground text-background`                                         |
| `bg-slate-950/60` (dialog backdrop)                                            | `bg-overlay`                                                            |
| Recharts hex colours                                                           | `var(--chart-N)`, `var(--chart-grid)`, `var(--chart-axis)` (DS5)        |
