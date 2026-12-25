# ADR-006: Tenant-Scoped Realtime Notifications via Socket.IO & Redis Pub/Sub

## Status

Accepted

## Context

Asynchronous worker alerts (Workflow A low-stock drafts, Workflow B shipment delay risk, Workflow C inventory anomalies) originate in either the API or separate worker container and must reach only authenticated browser clients belonging to that `orgId`, without dropping events across temporary disconnects.

## Decision

1. **Persisted Source of Truth (`Notification`)**: Persist all notifications inside MongoDB with indexed `{ orgId, isRead, createdAt }`, exposing REST endpoints (`GET /api/v1/notifications`, `PATCH /:id/read`, `POST /read-all`) for initial hydration and reconnect catch-up.
2. **JWT Handshake & Org Rooms**: Socket.IO middleware (`backend/src/realtime/socket.js`) verifies the access JWT on connection, derives `orgId` strictly from the verified claims (ignoring any client-supplied room/org query), and joins `org:${orgId}`.
3. **Reconnect Catch-Up (`notifications:sync`)**: Clients may pass `since` timestamp in auth or emit `notifications:sync` to fetch missed persisted notifications after reconnects.
4. **Redis Pub/Sub Bridge**: The standalone worker process (`backend/src/worker.js`) publishes org notification events over Redis channel `supplychainx:notifications`; the API Socket.IO server subscribes and emits strictly to `io.to('org:' + orgId)`.

## Consequences

- Strict tenant isolation on real-time broadcasts and zero lost notifications on client network drops.

## Amendment (overnight-4 J5, audit-1 F5): HTTP-raised notifications reach every replica

Workers published notifications on `NOTIFICATIONS_CHANNEL`, but notifications raised on HTTP paths (shipment delayed on create or track, high-risk delay prediction) were emitted to the local Socket.IO server only, so users on other replicas missed them until the next poll. These paths now call `deliverNotification` (`backend/src/realtime/userSockets.js`): it emits locally, then publishes with `origin: REPLICA_ID` (a per-process UUID, `realtime/rooms.js`). Each replica's subscriber skips messages carrying its own id, so the raising replica does not deliver twice, and other replicas relay the message to the recipients' rooms. A failed publish is logged and swallowed: the notification is already stored, and clients poll. Worker messages carry no origin and are relayed by every replica as before.

Proof: `backend/tests/integration/audit/f5-http-notifications-fanout.test.js` ([before](../evidence/sde3-95/J5-F5-before.txt), [after](../evidence/sde3-95/J5-F5-after.txt)).

## Amendment (overnight-4 J5, audit-1 F6): the client socket outlives its access token

The client opened the socket with a snapshot of the access token and never sent `since`. After the 15-minute token expired, any reconnect was rejected as UNAUTHORIZED. Socket.IO does not retry a middleware rejection, so live notifications stopped for the rest of the session. `frontend/src/hooks/notificationSocket.js` now sets `socket.auth` to the current token plus `since` (the moment it disconnected) before every reconnect. On an UNAUTHORIZED rejection it refreshes the token once and connects again. A second rejection before a successful connect is not retried, and a failed refresh leaves the socket closed (the app signs the user out).

Proof: `frontend/tests/unit/notification-socket-auth.test.jsx` ([before](../evidence/sde3-95/J5-F6-before.txt), [after](../evidence/sde3-95/J5-F6-after.txt)); mutation score of the module 100%.
