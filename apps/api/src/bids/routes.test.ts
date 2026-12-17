import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { buildApp } from "../app.js"
import { db } from "../db/client.js"
import { users } from "../db/schema.js"
import { signUp as register } from "../test/auth.js"
import {
  addMs,
  createLot,
  createUser,
  minutes,
  resetDb,
} from "../test/factories.js"

const app = buildApp()
const signUp = (role: "bidder" | "auctioneer") => register(app, role)

beforeAll(() => app.ready())
afterAll(() => app.close())
beforeEach(resetDb)

// Live lot on the real clock, since the route uses the server time.
async function liveLot() {
  const auctioneer = await createUser({ role: "auctioneer" })
  const now = new Date()
  return createLot(auctioneer.id, {
    startsAt: addMs(now, -minutes(10)),
    endsAt: addMs(now, minutes(60)),
  })
}

describe("POST /api/lots/:id/bids", () => {
  it("requires login", async () => {
    const lot = await liveLot()
    const response = await app.inject({
      method: "POST",
      url: `/api/lots/${lot.id}/bids`,
      payload: { amountCents: 10_000 },
    })
    expect(response.statusCode).toBe(401)
  })

  it("does not let the auctioneer place a bid", async () => {
    const lot = await liveLot()
    const { cookies } = await signUp("auctioneer")
    const response = await app.inject({
      method: "POST",
      url: `/api/lots/${lot.id}/bids`,
      cookies,
      payload: { amountCents: 10_000 },
    })
    expect(response.statusCode).toBe(403)
    expect(response.json().error.code).toBe("FORBIDDEN")
  })

  it("accepts the bidder's bid", async () => {
    const lot = await liveLot()
    const { id, cookies } = await signUp("bidder")
    await db.update(users).set({ balanceCents: 50_000 }).where(eq(users.id, id))

    const response = await app.inject({
      method: "POST",
      url: `/api/lots/${lot.id}/bids`,
      cookies,
      payload: { amountCents: 10_000 },
    })
    expect(response.statusCode).toBe(201)
    expect(response.json().bid).toMatchObject({ seq: 1, amountCents: 10_000 })
    expect(response.json().lot.minNextBidCents).toBe(10_500)
  })

  it("returns the reason for the refusal in the standard format", async () => {
    const lot = await liveLot()
    const { cookies } = await signUp("bidder")
    const response = await app.inject({
      method: "POST",
      url: `/api/lots/${lot.id}/bids`,
      cookies,
      payload: { amountCents: 10_000 },
    })
    expect(response.statusCode).toBe(422)
    expect(response.json().error).toMatchObject({
      code: "INSUFFICIENT_FUNDS",
      details: { availableCents: 0 },
    })
  })

  it("validates the request body", async () => {
    const lot = await liveLot()
    const { cookies } = await signUp("bidder")
    const response = await app.inject({
      method: "POST",
      url: `/api/lots/${lot.id}/bids`,
      cookies,
      payload: { amountCents: -5 },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe("VALIDATION_ERROR")
  })
})
