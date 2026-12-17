import type { FastifyRequest } from "fastify"
import { AppError } from "./errors.js"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

// Extra layer on top of SameSite=Lax: a POST coming from another site is refused.
// Without an Origin header (curl, other non-browser clients), the request goes through
export async function checkOrigin(request: FastifyRequest) {
  if (SAFE_METHODS.has(request.method)) return
  const origin = request.headers.origin
  if (origin === undefined) return

  let sameSite = false
  try {
    sameSite = new URL(origin).host === request.headers.host
  } catch {
    // invalid or "null" Origin
  }
  if (!sameSite) {
    throw new AppError(
      403,
      "FORBIDDEN_ORIGIN",
      "Request from a disallowed origin.",
    )
  }
}
