# ADR-023: Zero-Tolerance Code-Health Gates

## Status

Accepted

## Decision

Each gate below runs in CI's `lint-typecheck-audit` job and locally through `npm run verify` (`scripts/verify.js`).

| Gate                                | Tool / config                                                                                   | Rule                                                                                                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unused files, exports, dependencies | `knip.jsonc`                                                                                    | 0 findings. `tailwindcss` (CSS `@import`) and `k6` (runtime module) are ignored with reasons.                                                                                                       |
| Duplication                         | `.jscpd.json`                                                                                   | `threshold: 2` (%) over backend/frontend/ML/shared source                                                                                                                                           |
| Lint depth                          | `eslint-plugin-sonarjs` recommended + `sonarjs/cognitive-complexity: 12`                        | 0 errors on production source and scripts                                                                                                                                                           |
| Production dependencies             | `npm run audit:prod` (`--omit=dev --audit-level=high`) for root, backend, frontend; `pip-audit` | 0 high/critical                                                                                                                                                                                     |
| Self-describing files               | `scripts/purpose-check.js`                                                                      | Every JS/TS source opens with a `Purpose:` line; every Python module with a docstring                                                                                                               |
| Docs                                | `scripts/docs-check.js::citationError`                                                          | Links, anchors and `path::symbol` / `path::"test"` citations resolve; a symbol must be a declared export, function, class, typedef or Python def/class (the earlier substring fallback was removed) |

## Findings fixed to reach zero

- **knip:** 46 unused exports and 3 unused files (`types/index.js`, `types/stores.js`, `utils/dates.js`). Exports used only inside their own file lost `export`; dead classes and functions were deleted.
- **sonarjs:** 16 findings, all fixed:
  - `validate()` became a loop over request parts;
  - a duplicated-branch conditional was removed;
  - `Math.random` in a tracking suffix became `crypto.randomBytes`;
  - nested ternaries were unrolled;
  - `docs-check.js` was rewritten without super-linear regexes.
- **Duplication:** 2.16% → under 2% via `auditService.recordFor` (21 audit call sites) and `sendNewSession` (register and accept-invite).
- **npm audit:** `qs` (GHSA-q8mj, x5fp, 4mjr, 6pq8, moderate) was pulled in by Express 4.22.1; Express 4.22.3 resolves `qs` past the vulnerable range.

## Accepted findings

- Five dev-only moderate advisories (`minimatch`, `qs`) arrive transitively through `@stryker-mutator/core`. They are excluded by `--omit=dev`, are not high or critical, and never ship in an image.
