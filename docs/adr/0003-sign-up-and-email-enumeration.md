# 0003. Sign-up without revealing whether an email exists (and what this does not solve)

## Context

Sign-up answered "This email is already registered", which made it possible to find out who has an account. Hiding this completely requires email verification: sign-up would always answer "we sent you a link" and only the owner of the inbox would know the outcome. This project does not send email.

## Decision

- When the email already exists, the response is the generic message "Could not complete sign-up with these details." (400, code `REGISTRATION_FAILED`), without mentioning the email.
- The password hash runs before the insert, so the response time is similar in both cases.
- Login already answered the same way for a nonexistent email and a wrong password, and it verifies a dummy hash when the email does not exist.
- Sign-up has a per-IP rate limit (see ADR 0004).

## Consequences

- **Enumeration does not go away.** A successful sign-up opens the session right away, so anyone trying to register a free email can tell "created" from "refused". What exists is friction: a message without the word "registered", similar timing and 5 attempts per minute per IP.
- The timing measure is not a timing test: the tests only guarantee that the hash runs in both cases.
- The full solution (email verification) is out of scope.
