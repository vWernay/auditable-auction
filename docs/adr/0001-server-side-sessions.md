# 0001. Server-side sessions instead of JWT

## Context

The first version kept the session in a JWT inside an `httpOnly` cookie. A JWT is valid until it expires: logout only deleted the cookie in the browser, and anyone who had copied the token stayed authenticated for up to 7 days. The user's role was also stored in the token.

## Decision

The session now lives on the server, in the `sessions` table:
- The cookie carries a random 32-byte token with no data inside.
- The database stores only the SHA-256 hash of the token (`sessions.id`), along with `user_id`, `expires_at` and `revoked_at`.
- On every authenticated request, the server looks up the session by hash, checks that it was not revoked and has not expired, and reads the user's role from the `users` table.
- Logout sets `revoked_at`. In production the cookie has the `__Host-` prefix (it requires `Secure` and `Path=/`).
- `@fastify/jwt` and the `JWT_SECRET` variable were removed.

Rejected alternative: keep the JWT and store a `token_version` on the user. It is simpler, but logout would end all of a person's sessions at once, and there would still be no record of each session.

## Consequences

- Logout really works: the same cookie gets a 401 right after.
- Changing a user's role takes effect on the next request.
- One extra query per authenticated request.
- A leak of the `sessions` table does not hand out valid sessions, because it only holds hashes.
- A user's expired sessions are deleted at their login. Someone who never comes back leaves expired rows in the table; there is no cleanup job.
- There is no "log out of all devices" and no password change, so there is no way to end all of a person's sessions from the interface.
