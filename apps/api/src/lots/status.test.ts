import { describe, expect, it } from "vitest"
import { lotStatus } from "./status.js"

const startsAt = new Date("2026-10-23T12:00:00.000Z")
const endsAt = new Date("2026-10-23T13:00:00.000Z")
const lot = { startsAt, endsAt, cancelledAt: null }
const at = (iso: string) => new Date(iso)

describe("lotStatus", () => {
  it("is scheduled before the start", () => {
    expect(lotStatus(lot, at("2026-10-23T11:59:59.999Z"))).toBe("scheduled")
  })

  it("is live from the start instant", () => {
    expect(lotStatus(lot, startsAt)).toBe("live")
    expect(lotStatus(lot, at("2026-10-23T12:59:59.999Z"))).toBe("live")
  })

  it("is ended from the end instant", () => {
    expect(lotStatus(lot, endsAt)).toBe("ended")
  })

  it("cancelled wins over the time", () => {
    const cancelled = { ...lot, cancelledAt: startsAt }
    expect(lotStatus(cancelled, at("2026-10-23T12:30:00.000Z"))).toBe(
      "cancelled",
    )
    expect(lotStatus(cancelled, at("2026-10-23T09:00:00.000Z"))).toBe(
      "cancelled",
    )
  })
})
