# High contrast mode

High contrast is an optional preference, separate from the theme. It combines with light and dark: `data-contrast="high"` on `<html>` switches the token values in two blocks of [`frontend/src/index.css`](../../frontend/src/index.css):

- `:root:not(.dark)[data-contrast='high']` (light + high contrast)
- `:root.dark[data-contrast='high']` (dark + high contrast)

Both selectors have the same specificity and never match the same element, so neither depends on source order. Components do not change: they keep using the same token classes.

## What changes

| Aspect           | Light + high contrast                                  | Dark + high contrast                                 |
| ---------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| Page and text    | White page, `#020617` text (20.2:1)                    | `#020617` page, white text (20.2:1); cards `#0F172A` |
| Secondary text   | `#334155` (10.4:1)                                     | `#CBD5E1` (12.0:1 on cards)                          |
| Borders          | `#64748B` (4.8:1 on cards)                             | `#94A3B8` (7.0:1 on cards)                           |
| Input outlines   | `#334155` (10.4:1)                                     | `#CBD5E1` (13.6:1)                                   |
| Focus            | 3 px `#3730A3` outline                                 | 3 px `#C7D2FE` outline                               |
| Primary (indigo) | Deeper indigo `#3730A3`, buttons `#3730A3` / `#312E81` | Lighter indigo text `#C7D2FE`, buttons `#4338CA`     |
| Status text      | Darker: `#065F46`, `#92400E`, `#9F1239`, `#075985`     | Brighter: `#6EE7B7`, `#FCD34D`, `#FDA4AF`, `#BAE6FD` |
| Status surfaces  | Lightest tints (`-50`), so badge text gains contrast   | Deepest tints (`-950`), so badge text gains contrast |
| Charts           | Darker series, `#94A3B8` grid, `#334155` axis          | Brighter series, `#64748B` grid, `#CBD5E1` axis      |

Two rules outside the token blocks, unlayered so they win over Tailwind utilities:

- Content links (every `<a>` outside `<nav>`) are underlined, so they differ from body text by more than colour (WCAG 1.4.1).
- Disabled controls use 70% opacity instead of the 40–50% set by `disabled:opacity-*`, so their labels stay readable while still looking inactive.

The indigo identity stays: primary buttons, links and active navigation are still indigo, only further from the background.

Every value is checked by [`design-tokens-contrast.test.js`](../../frontend/tests/unit/design-tokens-contrast.test.js): body text 7:1 or more, other text 4.5:1 or more, borders, input outlines and the focus ring 3:1 or more. The ratios are in [tokens.md](tokens.md#contrast).

## How it is turned on

The switch in the top bar stores `scx-contrast` = `high` in `localStorage`; the inline script in `frontend/index.html` applies the attribute before React loads, so the first paint is already in high contrast. See [report.md](report.md) for persistence and flicker prevention.
