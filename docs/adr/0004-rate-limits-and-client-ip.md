# 0004. Rate limits and the client IP

## Context

Login and sign-up had no attempt limit, which allowed password guessing and burning CPU on argon2 hashes. The app runs behind the Heroku router, so the client IP comes from the `X-Forwarded-For` header.

## Decision

Limits with `@fastify/rate-limit`, kept in memory:

| Route                 | Limit                                                   |
| --------------------- | ------------------------------------------------------- |
| `POST /auth/login`    | 5 per minute per IP and email, and 20 per minute per IP |
| `POST /auth/register` | 5 per minute per IP                                     |
| `POST /lots/:id/bids` | 30 per minute per user                                  |
| all routes            | 300 per minute per IP                                   |
- The login and sign-up limits run before the password hash.
- The response is `429` with the code `RATE_LIMITED` and the `Retry-After` header.
- The client IP is the last address in `X-Forwarded-For` (`trustProxy` trusts one hop). With `trustProxy: true` the first one would count, and the client can forge it to get a fresh counter.

## Consequences

- The counter lives in process memory: it resets with the app and does not work across several instances. The app is already single-instance (see "Real time" in the README).
- People behind the same IP (a NAT network) share the limit.
- The "one hop" rule assumes Heroku is the only proxy in front. This was not checked in production.
- The tests turn the limit off by default (many accounts from the same IP); `rate-limit.test.ts` turns it on.
