# 0005. Security headers and origin check

## Context

Responses had no CSP, HSTS or `nosniff`, and nothing reinforced the cookie's `SameSite=Lax` against requests coming from other sites.

## Decision

- `@fastify/helmet` on all responses. The CSP allows `'self'` and, for images, `https://cards.scryfall.io` and `data:`. `connect-src` is only `'self'` (the API and SSE are same-origin). `frame-ancestors 'none'` stops the site from being embedded in another one.
- `style-src` includes `'unsafe-inline'`, because Mantine injects inline styles. There is no `'unsafe-inline'` in `script-src`.
- The Swagger UI has the CSP of `@fastify/swagger-ui` itself, with `'unsafe-inline'` for styles, because its bundle applies styles from script.
- HSTS only in production (180 days, with subdomains). On `localhost` the browser should not pin HTTPS.
- Requests that change state (`POST`, `PUT`, `PATCH`, `DELETE`) with an `Origin` different from the `Host` get a 403 `FORBIDDEN_ORIGIN`.

## Consequences

- `'unsafe-inline'` for styles is a known weakening. Replacing it with a nonce would require the server to rewrite `index.html` on every response.
- The origin check only acts when the browser sends `Origin`. Requests without that header (curl, other clients) pass; they do not carry another person's browser cookie.
- The CSP was checked by opening the screens in Chrome with no console errors; see the README for what was covered.
