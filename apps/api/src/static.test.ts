import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { buildApp } from "./app.js"

const html = { accept: "text/html,application/xhtml+xml" }
let dir: string
let withSite: ReturnType<typeof buildApp>
let apiOnly: ReturnType<typeof buildApp>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "web-"))
  mkdirSync(join(dir, "assets"))
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>site</title>")
  writeFileSync(join(dir, "favicon.svg"), "<svg/>")
  writeFileSync(join(dir, "assets", "app-abc123.js"), "console.log(1)")

  withSite = buildApp({ webDir: dir })
  apiOnly = buildApp()
  await Promise.all([withSite.ready(), apiOnly.ready()])
})

afterAll(async () => {
  await Promise.all([withSite.close(), apiOnly.close()])
  rmSync(dir, { recursive: true, force: true })
})

const get = (url: string, headers: Record<string, string> = {}) =>
  withSite.inject({ method: "GET", url, headers })

describe("site served by the API", () => {
  it("serves index.html at the root, without caching", async () => {
    const response = await get("/", html)
    expect(response.statusCode).toBe(200)
    expect(response.headers["content-type"]).toContain("text/html")
    expect(response.body).toContain("<title>site</title>")
    expect(response.headers["cache-control"]).toBe("no-cache")
  })

  it("hashed files under /assets/ are cached forever", async () => {
    const response = await get("/assets/app-abc123.js")
    expect(response.statusCode).toBe(200)
    expect(response.headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    )
  })

  it("files without a hash are always revalidated", async () => {
    const response = await get("/favicon.svg")
    expect(response.statusCode).toBe(200)
    expect(response.headers["cache-control"]).toBe("no-cache")
  })

  it("site addresses fall back to index.html (React routes)", async () => {
    for (const url of ["/lots/abc", "/login", "/?status=ended&page=2"]) {
      const response = await get(url, html)
      expect(response.statusCode, url).toBe(200)
      expect(response.body, url).toContain("<title>site</title>")
    }
  })

  it("the API still answers and unknown /api routes return a JSON 404", async () => {
    const health = await get("/api/health", html)
    expect(health.statusCode).toBe(200)
    expect(health.json()).toEqual({ status: "ok" })

    const missing = await get("/api/does-not-exist", html)
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe("NOT_FOUND")
  })

  it("clients that do not ask for a page get a JSON 404, not index.html", async () => {
    const response = await get("/lots/abc", { accept: "application/json" })
    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe("NOT_FOUND")
  })

  it("only GET falls back to index.html", async () => {
    const response = await withSite.inject({
      method: "POST",
      url: "/lots/abc",
      headers: html,
    })
    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe("NOT_FOUND")
  })

  it("does not serve files from outside the site folder", async () => {
    for (const url of [
      "/../package.json",
      "/%2e%2e/package.json",
      "/..%2fpackage.json",
    ]) {
      const response = await get(url)
      expect(response.body, url).not.toContain('"name"')
    }
  })

  it("without the site folder, the root is still a JSON 404", async () => {
    const response = await apiOnly.inject({
      method: "GET",
      url: "/",
      headers: html,
    })
    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe("NOT_FOUND")
  })
})
