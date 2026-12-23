# Overnight run: decisions

Each decision taken without the owner, unattended: what, why, and the alternatives considered.

## D0. Test infrastructure

- **What:** the Redis integration suite runs against a disposable `redis:7.4.1-alpine` container on port 6380 (`docker run --rm`, no volume), database 15.
- **Why:** the Compose stack is not running, and nothing may touch its data.
- **Alternatives:** starting the Compose stack (it would create or reuse its volumes); skipping the Redis suite (it would leave the queue claims unproven).

## D1. F6: two tabs refreshing at once (ADR-037)

- **What:** the server rotates a refresh token only if it is still live; concurrent losers are handled as reuse (family revoked, `401 TOKEN_REUSE_DETECTED`). The browser serialises refreshes across tabs with the Web Locks API (`navigator.locks`, lock `supplychainx-auth-refresh`); without the API it refreshes unlocked.
- **Why:** the instruction was "loser treated as reuse per existing policy", which would log out a user whose two tabs refresh together. A cross-tab lock removes that case without weakening reuse detection. The owner's earlier decision ruled out a server grace window without a separate security justification.
- **Alternatives:** BroadcastChannel alone (the owner's earlier wording) cannot provide mutual exclusion, so it does not prevent the race; it is recorded in ADR-037 as an optional later optimisation. Server grace window: rejected (accepts a stolen parent during the window).
