import { randomUUID } from "node:crypto"
import argon2 from "argon2"
import type { FastifyInstance } from "fastify"
import { db } from "../db/client.js"
import { users } from "../db/schema.js"

const PASSWORD = "demo12345"
const passwordHash = await argon2.hash(PASSWORD)

// Bidder: signs up through the API. Auctioneer: created directly in the database
// (public sign-up does not accept that role), then logs in.
export async function signUp(
  app: FastifyInstance,
  role: "bidder" | "auctioneer",
  email = `${role}@example.com`,
) {
  if (role === "bidder") {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { name: "Test", email, password: PASSWORD },
    })
    const { id } = response.json()
    const cookie = response.cookies.find((c) => c.name === "token")
    return { id: id as string, cookies: { token: cookie?.value ?? "" } }
  }

  const id = randomUUID()
  await db.insert(users).values({ id, name: "Test", email, passwordHash, role })
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email, password: PASSWORD },
  })
  const cookie = response.cookies.find((c) => c.name === "token")
  return { id, cookies: { token: cookie?.value ?? "" } }
}
