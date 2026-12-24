# ADR-041: Live Notifications by Role and User Rooms

## Status

Accepted (overnight 2, finding G2). Completes F14, which made the notification list honour `recipientRoles` but left live Socket.IO pushes going to the whole org.

## Context

Every socket joined one room per org, and every notification was pushed to it. An inventory alert reached a warehouse manager live, although their list no longer showed it. A user whose role changed kept receiving the old role's alerts until they reconnected. A deactivated user's open socket kept receiving the org's notifications until it closed by itself.

## Decision

1. **Rooms.** On connect, a socket joins `org:<orgId>`, `org:<orgId>:role:<role>` and `org:<orgId>:user:<userId>`, from its verified JWT (`backend/src/realtime/rooms.js`).
2. **Routing** (`emitNotification`, `backend/src/realtime/userSockets.js`): a notification with a `recipientUserId` goes to that user's room only. Otherwise it goes to the rooms of its `recipientRoles`, and Socket.IO sends it once to a socket that is in several of them. Only a payload with neither, an older shape that real notifications no longer have, still goes to the org room, as before. The server decides; nothing is filtered on the client.
3. **The list matches.** A notification with `recipientUserId` is listed for that user only. Otherwise the F14 rule applies (role in `recipientRoles`).
4. **Changes reach open sockets.** After a role change commits, the user's sockets leave their old role room and join the new one. After a deactivation or a password reset commits, the user's sockets are disconnected. `createUserSocketEvents` applies the change on this replica and publishes it on the existing Redis channel (`supplychainx:org_notifications`, as `{ userEvent }`), so every replica applies it to its own sockets. Applying it twice is harmless. A failure is logged and never fails the request: the change itself is already committed.
5. **Cross-replica notifications** keep using the same channel. The relay now routes `notification:created` by recipients instead of to the whole org.

## Alternatives considered

- **Filter on the client:** the payload would still reach users it is not for.
- **Check each socket's role at send time** (iterate the org room and compare): it works only for sockets on this replica, and it costs a pass over the org's sockets for every notification.
- **The Socket.IO Redis adapter** (`io.in(room)` across replicas): a new dependency and a second Redis connection pattern, where the existing channel already does the job.

## Consequences

- A user sees live exactly what their list shows.
- Disconnecting a deactivated user's sockets does not stop a client from reconnecting with an access token that is still valid. That gap is closed by G3 (token versions), which also checks the version at the socket handshake.
- Room names include org, role and user ids; they are server-side only.

## Proof

- `backend/tests/integration/socket-role-rooms.test.js` (a real Socket.IO server and clients; [before](../evidence/sde3-code/G2-before.txt), [after](../evidence/sde3-code/G2-after.txt)):
  - live notifications reach only users whose role is a recipient, through both the direct path and the cross-replica relay;
  - a notification for one user reaches only that user;
  - another org never receives one, even a user with the same role;
  - a role change moves open sockets at once;
  - deactivation disconnects them.
- `backend/tests/integration/notification-recipients.test.js`: a notification for one user is listed for that user only ([before](../evidence/sde3-code/G2-list-before.txt), [after](../evidence/sde3-code/G2-list-after.txt)).
- The existing `socket-realtime.test.js` (org-room primitive, relay of an older payload to the org) and the cross-org isolation in `workflowA-notifications-socket.test.js` pass unchanged.
