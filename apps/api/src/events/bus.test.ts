import { describe, expect, it, vi } from "vitest"
import { createLotEvents, type LotEvent } from "./bus.js"

const cancelled: LotEvent = { type: "cancelled", data: {} }

describe("createLotEvents", () => {
  it("delivers the event only to subscribers of that lot", () => {
    const bus = createLotEvents()
    const a = vi.fn()
    const b = vi.fn()
    bus.subscribe("lot-a", a)
    bus.subscribe("lot-b", b)

    bus.publish("lot-a", cancelled)

    expect(a).toHaveBeenCalledWith(cancelled)
    expect(b).not.toHaveBeenCalled()
  })

  it("delivers to all subscribers of the same lot", () => {
    const bus = createLotEvents()
    const first = vi.fn()
    const second = vi.fn()
    bus.subscribe("lot", first)
    bus.subscribe("lot", second)

    bus.publish("lot", cancelled)

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it("stops delivering after unsubscribing", () => {
    const bus = createLotEvents()
    const listener = vi.fn()
    const unsubscribe = bus.subscribe("lot", listener)

    unsubscribe()
    bus.publish("lot", cancelled)

    expect(listener).not.toHaveBeenCalled()
    expect(bus.count("lot")).toBe(0)
  })

  it("unsubscribing twice does not affect the others", () => {
    const bus = createLotEvents()
    const keep = vi.fn()
    const unsubscribe = bus.subscribe("lot", () => {})
    bus.subscribe("lot", keep)

    unsubscribe()
    unsubscribe()
    bus.publish("lot", cancelled)

    expect(keep).toHaveBeenCalledTimes(1)
    expect(bus.count("lot")).toBe(1)
  })

  it("a failing subscriber does not stop the others", () => {
    const bus = createLotEvents()
    const healthy = vi.fn()
    bus.subscribe("lot", () => {
      throw new Error("broken connection")
    })
    bus.subscribe("lot", healthy)

    expect(() => bus.publish("lot", cancelled)).not.toThrow()
    expect(healthy).toHaveBeenCalledTimes(1)
  })

  it("a subscriber added during publishing only gets the next event", () => {
    const bus = createLotEvents()
    const late = vi.fn()
    bus.subscribe("lot", () => {
      bus.subscribe("lot", late)
    })

    bus.publish("lot", cancelled)
    expect(late).not.toHaveBeenCalled()

    bus.publish("lot", cancelled)
    expect(late).toHaveBeenCalledTimes(1)
  })

  it("publishing to a lot with no subscribers does nothing", () => {
    const bus = createLotEvents()
    expect(() => bus.publish("nobody", cancelled)).not.toThrow()
    expect(bus.count("nobody")).toBe(0)
  })
})
