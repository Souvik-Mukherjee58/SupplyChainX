# ADR-003: Integer Money (Paise) & Integer Quantities

## Status

Accepted

## Context

IEEE-754 floating-point arithmetic introduces rounding drift (`0.1 + 0.2 !== 0.3`) in financial ledgers and weighted average cost valuations.

## Decision

- Store and transmit all monetary values as integer minor units (paise, suffix `Paise`), validated with `z.number().int().min(0)`.
- Store and validate all stock quantities as integers.
- Perform weighted average cost and proportional issue/transfer valuation using `BigInt` integer division so total value across receipts, issues, and inter-warehouse transfers is conserved to the exact paisa.

## Consequences

- Zero floating-point arithmetic on money paths; frontend formats integer paise for display (`formatPaise`).
