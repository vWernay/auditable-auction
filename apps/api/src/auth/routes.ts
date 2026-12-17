import argon2 from "argon2"
import { eq } from "drizzle-orm"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { z } from "zod"
import { db } from "../db/client.js"
import { userRole, users } from "../db/schema.js"
import { AppError } from "../errors.js"
import { limitBy } from "../rate-limit.js"
import { authenticate } from "./guards.js"
import {
  endSessionCookie,
  revokeSession,
  SESSION_COOKIE,
  startSession,
} from "./sessions.js"

// Spends the same verification time when the email does not exist.
const dummyHash = await argon2.hash("dummy-password")

const email = z.string().trim().toLowerCase().pipe(z.email())

const userSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(userRole.enumValues),
})

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } }
  return e?.code === "23505" || e?.cause?.code === "23505"
}

const MINUTE = 60_000

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  // Before any password hashing, so the limit also protects the CPU
  const registerLimit = limitBy(app, {
    name: "register-ip",
    max: 5,
    windowMs: MINUTE,
    key: (request) => request.ip,
  })
  const loginByIp = limitBy(app, {
    name: "login-ip",
    max: 20,
    windowMs: MINUTE,
    key: (request) => request.ip,
  })
  const loginByIpAndEmail = limitBy(app, {
    name: "login-ip-email",
    max: 5,
    windowMs: MINUTE,
    key: (request) =>
      `${request.ip}:${(request.body as { email: string }).email}`,
  })

  app.post(
    "/register",
    {
      preHandler: registerLimit,
      schema: {
        body: z.object({
          name: z.string().trim().min(1).max(100),
          email,
          password: z.string().min(8).max(128),
        }),
        response: { 201: userSchema },
      },
    },
    async (request, reply) => {
      // The role never comes from the body: every public sign-up is a bidder
      const { name, email, password } = request.body
      const passwordHash = await argon2.hash(password)

      try {
        const [user] = await db
          .insert(users)
          .values({ name, email, passwordHash, role: "bidder" })
          .returning({
            id: users.id,
            name: users.name,
            email: users.email,
            role: users.role,
          })
        await startSession(reply, user.id)
        return reply.code(201).send(user)
      } catch (err) {
        if (isUniqueViolation(err)) {
          // Doesn't say the email already exists. The hash above runs in both cases
          throw new AppError(
            400,
            "REGISTRATION_FAILED",
            "Could not complete sign-up with these details.",
          )
        }
        throw err
      }
    },
  )

  app.post(
    "/login",
    {
      preHandler: [loginByIp, loginByIpAndEmail],
      schema: {
        body: z.object({ email, password: z.string().min(1).max(128) }),
        response: { 200: userSchema },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body
      const [user] = await db.select().from(users).where(eq(users.email, email))

      const valid = await argon2.verify(
        user?.passwordHash ?? dummyHash,
        password,
      )
      if (!user || !valid) {
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid email or password.",
        )
      }

      await startSession(reply, user.id)
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      }
    },
  )

  // Also answers 204 without a session: logging out twice is not an error
  app.post("/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE]
    if (token) await revokeSession(token)
    endSessionCookie(reply)
    return reply.code(204).send()
  })

  app.get(
    "/me",
    {
      preHandler: authenticate,
      schema: { response: { 200: userSchema } },
    },
    async (request) => {
      const [user] = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
        })
        .from(users)
        .where(eq(users.id, request.user.sub))

      if (!user) {
        throw new AppError(401, "UNAUTHENTICATED", "Log in to continue.")
      }
      return user
    },
  )
}
