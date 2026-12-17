import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { buildApp } from "./app.js"
import { signUp } from "./test/auth.js"
import { createLot, createUser, resetDb } from "./test/factories.js"

const app = buildApp({ rateLimit: true })

beforeAll(() => app.ready())
afterAll(() => app.close())
beforeEach(resetDb)

let nextIp = 10
// each test uses its own IP, because the counter lives in the app's memory
const newIp = () => `10.1.0.${nextIp++}`

const login = (ip: string, email: string, password = "wrong-wrong") =>
  app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: ip,
    payload: { email, password },
  })

const register = (ip: string, email: string, headers = {}) =>
  app.inject({
    method: "POST",
    url: "/api/auth/register",
    remoteAddress: ip,
    headers,
    payload: { name: "Ana", email, password: "demo12345", role: "bidder" },
  })

describe("login rate limit", () => {
  it("the 6th attempt from the same IP and email gets 429 RATE_LIMITED", async () => {
    const ip = newIp()
    for (let i = 0; i < 5; i++) {
      expect((await login(ip, "ana@example.com")).statusCode).toBe(401)
    }
    const blocked = await login(ip, "ana@example.com")
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().error.code).toBe("RATE_LIMITED")
    expect(blocked.json().error.details.retryAfterSeconds).toBeGreaterThan(0)
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0)
  })

  it("the block applies even with the right password", async () => {
    const ip = newIp()
    await register(newIp(), "ana@example.com")
    for (let i = 0; i < 5; i++) await login(ip, "ana@example.com")
    const blocked = await login(ip, "ana@example.com", "demo12345")
    expect(blocked.statusCode).toBe(429)
  })

  it("another email from the same IP still has attempts", async () => {
    const ip = newIp()
    for (let i = 0; i < 6; i++) await login(ip, "ana@example.com")
    expect((await login(ip, "bruno@example.com")).statusCode).toBe(401)
  })

  it("the same email from another IP is not blocked", async () => {
    for (let i = 0; i < 6; i++) await login(newIp(), "ana@example.com")
    expect((await login(newIp(), "ana@example.com")).statusCode).toBe(401)
  })

  it("switching emails does not escape the per-IP limit (20 per minute)", async () => {
    const ip = newIp()
    for (let i = 0; i < 20; i++) await login(ip, `u${i}@example.com`)
    const blocked = await login(ip, "u99@example.com")
    expect(blocked.statusCode).toBe(429)
  })

  it("an email in a different case counts as the same one", async () => {
    const ip = newIp()
    for (let i = 0; i < 5; i++) await login(ip, "ANA@example.com")
    expect((await login(ip, "ana@example.com")).statusCode).toBe(429)
  })
})

describe("sign-up rate limit", () => {
  it("the 6th sign-up from the same IP gets 429", async () => {
    const ip = newIp()
    for (let i = 0; i < 5; i++) {
      expect((await register(ip, `u${i}@example.com`)).statusCode).toBe(201)
    }
    const blocked = await register(ip, "u6@example.com")
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().error.code).toBe("RATE_LIMITED")
  })

  it("a forged X-Forwarded-For in front does not give a fresh counter", async () => {
    // Heroku appends the real IP at the end; whatever the client sends comes before it
    const ip = newIp()
    for (let i = 0; i < 5; i++) {
      await register(ip, `u${i}@example.com`, {
        "x-forwarded-for": `9.9.9.${i}, 203.0.113.7`,
      })
    }
    const blocked = await register(ip, "u6@example.com", {
      "x-forwarded-for": "8.8.8.8, 203.0.113.7",
    })
    expect(blocked.statusCode).toBe(429)
  })
})

describe("global and bid limits", () => {
  it("going over 300 requests per minute from the same IP gets 429", async () => {
    const ip = newIp()
    const get = () =>
      app.inject({ method: "GET", url: "/api/health", remoteAddress: ip })
    let last = 200
    for (let i = 0; i < 301; i++) last = (await get()).statusCode
    expect(last).toBe(429)
  })

  it("the 31st bid from the same user in one minute gets 429", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id)
    const bidder = await signUp(app, "bidder", "bids@example.com")
    const bid = () =>
      app.inject({
        method: "POST",
        url: `/api/lots/${lot.id}/bids`,
        remoteAddress: newIp(),
        cookies: bidder.cookies,
        payload: { amountCents: 1 },
      })
    let last = 0
    for (let i = 0; i < 31; i++) last = (await bid()).statusCode
    // the first 30 reach the bid rules (rejected for amount or balance); the 31st is blocked before that
    expect(last).toBe(429)
  })
})
