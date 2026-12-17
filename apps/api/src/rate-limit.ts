import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { AppError } from "./errors.js"

const tooMany = (seconds: number) =>
  new AppError(
    429,
    "RATE_LIMITED",
    `Too many attempts. Try again in ${seconds} s.`,
    { retryAfterSeconds: seconds },
  )

// Global limit error (the plugin throws what this builder returns)
export const globalLimitError = (_req: FastifyRequest, ctx: { ttl: number }) =>
  tooMany(Math.ceil(ctx.ttl / 1000))

type Rule = {
  name: string
  max: number
  windowMs: number
  key: (request: FastifyRequest) => string
}

// Extra limit for one route. The name goes in the key so rules don't mix
export function limitBy(app: FastifyInstance, rule: Rule) {
  // without the plugin (tests), no limiting
  if (!app.hasDecorator("createRateLimit")) return async () => {}
  const check = app.createRateLimit({
    max: rule.max,
    timeWindow: rule.windowMs,
    keyGenerator: (request) => `${rule.name}:${rule.key(request)}`,
  })
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const result = await check(request)
    if (result.isAllowed || !result.isExceeded) return
    reply.header("retry-after", result.ttlInSeconds)
    throw tooMany(result.ttlInSeconds)
  }
}
