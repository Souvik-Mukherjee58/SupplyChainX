# Overnight 6: decisions made without the owner

## D1. P3: where strict k6 runs

The brief asks for strict k6 on pull requests into `main` and for strict k6 to pass on this branch. A branch can only be verified without a pull request (which the brief forbids opening) if pushes run strict too. The smoke job therefore runs strict on every push, on `workflow_dispatch` and on pull requests into `main`; only pull requests into other branches keep the `pr` mode (ADR-016 amendment). The `pr` mode stays in `loadtests/smoke.js` for those.
