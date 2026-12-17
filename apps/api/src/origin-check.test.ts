import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { buildApp } from "./app.js"

const app = buildApp()

beforeAll(() => app.ready())
afterAll(() => app.close())

// Getting past the origin check here means reaching the login and getting a 401
const post = (headers: Record<string, string>) =>
  app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: "nobody@example.com", password: "any-password" },
    headers: { host: "mesa.example.com", ...headers },
  })

describe("Origin header check", () => {
  it("rejects a POST with an Origin from another site", async () => {
    const response = await post({ origin: "https://site-malicioso.example" })
    expect(response.statusCode).toBe(403)
    expect(response.json().error.code).toBe("FORBIDDEN_ORIGIN")
  })

  it("rejects a 'null' Origin and an invalid Origin", async () => {
    expect((await post({ origin: "null" })).statusCode).toBe(403)
    expect((await post({ origin: "garbage" })).statusCode).toBe(403)
  })

  it("rejects another subdomain and another port", async () => {
    expect(
      (await post({ origin: "https://evil.mesa.example.com" })).statusCode,
    ).toBe(403)
    expect(
      (await post({ origin: "https://mesa.example.com:8443" })).statusCode,
    ).toBe(403)
  })

  it("accepts a POST with the site's own Origin", async () => {
    const response = await post({ origin: "https://mesa.example.com" })
    expect(response.statusCode).toBe(401)
    expect(response.json().error.code).toBe("INVALID_CREDENTIALS")
  })

  it("accepts a POST without Origin (curl, other clients)", async () => {
    expect((await post({})).statusCode).toBe(401)
  })

  it("does not block GET, even with a foreign Origin", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/health",
      headers: { host: "mesa.example.com", origin: "https://outro.example" },
    })
    expect(response.statusCode).toBe(200)
  })

  it("also applies to PUT, PATCH and DELETE", async () => {
    for (const method of ["PUT", "PATCH", "DELETE"] as const) {
      const response = await app.inject({
        method,
        url: "/api/lots/x",
        headers: { host: "mesa.example.com", origin: "https://outro.example" },
      })
      expect(response.statusCode).toBe(403)
    }
  })
})
