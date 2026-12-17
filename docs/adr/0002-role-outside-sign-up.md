# 0002. The role does not come from the sign-up body

## Context

`POST /api/auth/register` accepted `role` in the body. Anyone could send `"auctioneer"` and create lots, and the sign-up screen had a selector for it.

## Decision

- Public sign-up always creates a bidder. A `role` sent in the body is ignored.
- Auctioneers are created outside the public API, by the `user:create` script (and by the seed, for the demo accounts).
- The role used on routes always comes from the `users` table, never from the request.

## Consequences

- There is no way to become an auctioneer through the public API.
- Creating an auctioneer requires access to the environment (a terminal with `DATABASE_URL`). There is no admin screen.
- There is no administrator role: whoever has access to the database or the script is, in practice, the administrator.
