import argon2 from "argon2"
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { buildApp } from "../app.js"
import { resetDb } from "../test/factories.js"

const app = buildApp()

beforeAll(() => app.ready())
afterAll(() => app.close())
beforeEach(resetDb)

const register = (email: string) =>
  app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { name: "Ana", email, password: "demo12345", role: "bidder" },
  })

describe("sign-up with an email already in use", () => {
  it("answers with a generic message, without naming the email or saying it is registered", async () => {
    await register("ana@example.com")
    const response = await register("ana@example.com")

    expect(response.statusCode).toBe(400)
    const { error } = response.json()
    expect(error.code).toBe("REGISTRATION_FAILED")
    expect(error.message).toBe("Could not complete sign-up with these details.")
    expect(response.body).not.toMatch(
      /registered|exists|already|ana@example\.com|taken/i,
    )
  })

  it("does not open a session when sign-up fails", async () => {
    await register("ana@example.com")
    const response = await register("ana@example.com")
    expect(response.cookies).toHaveLength(0)
  })

  it("the email in a different case is also the same", async () => {
    await register("ana@example.com")
    const response = await register("ANA@example.com")
    expect(response.json().error.code).toBe("REGISTRATION_FAILED")
  })

  it("runs the password hash in both cases, so the timing does not give it away", async () => {
    const hash = vi.spyOn(argon2, "hash")
    await register("new@example.com")
    const afterNew = hash.mock.calls.length
    await register("new@example.com")
    const afterDuplicate = hash.mock.calls.length
    hash.mockRestore()

    expect(afterNew).toBe(1)
    expect(afterDuplicate - afterNew).toBe(1)
  })
})
