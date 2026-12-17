import { asc, eq } from "drizzle-orm"
import { beforeEach, describe, expect, it } from "vitest"
import { chain } from "../audit/index.js"
import { db } from "../db/client.js"
import { bids, lots, users } from "../db/schema.js"
import {
  addMs,
  createLot,
  createUser,
  minutes,
  resetDb,
  T0,
} from "../test/factories.js"
import { placeBid } from "./service.js"

const inLot = (ms: number) => () => addMs(T0, ms)

let auctioneer: Awaited<ReturnType<typeof createUser>>
let ana: Awaited<ReturnType<typeof createUser>>
let bruno: Awaited<ReturnType<typeof createUser>>

beforeEach(async () => {
  await resetDb()
  auctioneer = await createUser({ role: "auctioneer" })
  ana = await createUser({ balanceCents: 100_000 })
  bruno = await createUser({ balanceCents: 100_000 })
})

const bid = (
  lotId: string,
  bidder: { id: string },
  amountCents: number,
  clock = inLot(minutes(10)),
) => placeBid({ lotId, bidderId: bidder.id, amountCents }, clock)

async function expectRejected(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code })
}

async function loadAudit(lotId: string) {
  const [lot] = await db.select().from(lots).where(eq(lots.id, lotId))
  const rows = await db
    .select()
    .from(bids)
    .where(eq(bids.lotId, lotId))
    .orderBy(asc(bids.seq))
  return chain.verify(lot, rows)
}

describe("amount rules", () => {
  it("accepts a first bid equal to the starting bid", async () => {
    const lot = await createLot(auctioneer.id)
    const result = await bid(lot.id, ana, 10_000)

    expect(result.bid.seq).toBe(1)
    expect(result.lot.minNextBidCents).toBe(10_500)

    const [saved] = await db.select().from(lots).where(eq(lots.id, lot.id))
    expect(saved.currentBidCents).toBe(10_000)
    expect(saved.leaderId).toBe(ana.id)
    expect(saved.bidCount).toBe(1)
  })

  it("rejects a first bid below the starting bid", async () => {
    const lot = await createLot(auctioneer.id)
    await expect(bid(lot.id, ana, 9_999)).rejects.toMatchObject({
      code: "BID_BELOW_MINIMUM",
      details: { minimumCents: 10_000 },
    })
  })

  it("requires the minimum increment on later bids", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000)

    await expect(bid(lot.id, bruno, 10_499)).rejects.toMatchObject({
      code: "BID_BELOW_MINIMUM",
      details: { minimumCents: 10_500 },
    })
    expect((await bid(lot.id, bruno, 10_500)).bid.seq).toBe(2)
  })

  it("does not let the leader outbid themselves", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000)
    await expectRejected(bid(lot.id, ana, 20_000), "ALREADY_WINNING")
  })

  it("stores nothing when the bid is rejected", async () => {
    const lot = await createLot(auctioneer.id)
    await expectRejected(bid(lot.id, ana, 1), "BID_BELOW_MINIMUM")
    expect(await db.select().from(bids)).toHaveLength(0)
  })
})

describe("lot window", () => {
  it("rejects a bid before the start", async () => {
    const lot = await createLot(auctioneer.id)
    await expect(bid(lot.id, ana, 10_000, inLot(-1))).rejects.toMatchObject({
      code: "LOT_NOT_STARTED",
      details: { startsAt: T0.toISOString() },
    })
  })

  it("accepts at the start instant and rejects at the end instant", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000, inLot(0))
    await expectRejected(
      bid(lot.id, bruno, 10_500, inLot(minutes(60))),
      "LOT_ENDED",
    )
  })

  it("rejects a bid on a cancelled lot", async () => {
    const lot = await createLot(auctioneer.id, { cancelledAt: T0 })
    await expectRejected(bid(lot.id, ana, 10_000), "LOT_CANCELLED")
  })

  it("answers 404 for a lot that does not exist", async () => {
    await expectRejected(
      bid("00000000-0000-4000-8000-000000000000", ana, 10_000),
      "NOT_FOUND",
    )
  })
})

describe("anti-sniping", () => {
  it("extends the end to 2 minutes after a bid placed in the last 2 minutes", async () => {
    const lot = await createLot(auctioneer.id)
    const now = addMs(T0, minutes(59) + 30_000)
    const result = await bid(lot.id, ana, 10_000, () => now)

    expect(result.lot.extended).toBe(true)
    expect(result.lot.endsAt).toEqual(addMs(now, minutes(2)))

    const [saved] = await db.select().from(lots).where(eq(lots.id, lot.id))
    expect(saved.endsAt).toEqual(addMs(now, minutes(2)))
    expect(saved.originalEndsAt).toEqual(lot.originalEndsAt)
  })

  it("leaves the end alone when more than 2 minutes remain", async () => {
    const lot = await createLot(auctioneer.id)
    const result = await bid(lot.id, ana, 10_000, inLot(minutes(57)))

    expect(result.lot.extended).toBe(false)
    expect(result.lot.endsAt).toEqual(lot.endsAt)
  })

  it("accepts a bid during the extension and extends again", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000, inLot(minutes(59)))
    // the end is now T0 + 61min
    const result = await bid(lot.id, bruno, 10_500, inLot(minutes(60) + 30_000))
    expect(result.lot.endsAt).toEqual(addMs(T0, minutes(62) + 30_000))
  })
})

describe("committed balance", () => {
  it("rejects a bid above the available balance", async () => {
    const poor = await createUser({ balanceCents: 5_000 })
    const lot = await createLot(auctioneer.id)
    await expect(bid(lot.id, poor, 10_000)).rejects.toMatchObject({
      code: "INSUFFICIENT_FUNDS",
      details: { availableCents: 5_000 },
    })
  })

  it("commits the amount while leading and releases it when outbid", async () => {
    const user = await createUser({ balanceCents: 15_000 })
    const lotA = await createLot(auctioneer.id)
    const lotB = await createLot(auctioneer.id, { startingBidCents: 6_000 })

    await bid(lotA.id, user, 10_000)
    await expect(bid(lotB.id, user, 6_000)).rejects.toMatchObject({
      code: "INSUFFICIENT_FUNDS",
      details: { availableCents: 5_000 },
    })

    await bid(lotA.id, bruno, 10_500)
    expect((await bid(lotB.id, user, 6_000)).bid.seq).toBe(1)
  })

  it("does not debit the balance on a bid", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000)
    const [saved] = await db.select().from(users).where(eq(users.id, ana.id))
    expect(saved.balanceCents).toBe(100_000)
  })
})

describe("concurrency", () => {
  it("the same bidder across many lots can only commit what they have", async () => {
    const user = await createUser({ balanceCents: 15_000 })
    // many lots so the transactions really overlap
    const manyLots = await Promise.all(
      Array.from({ length: 8 }, () => createLot(auctioneer.id)),
    )

    const results = await Promise.allSettled(
      manyLots.map((lot) => bid(lot.id, user, 10_000)),
    )

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({ code: "INSUFFICIENT_FUNDS" })
      }
    }
  })

  it("two equal bids on the same lot: one goes in and the other is rejected", async () => {
    const lot = await createLot(auctioneer.id)

    const results = await Promise.allSettled([
      bid(lot.id, ana, 10_000),
      bid(lot.id, bruno, 10_000),
    ])

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    const rejected = results.find((r) => r.status === "rejected")
    expect(rejected?.reason).toMatchObject({ code: "BID_BELOW_MINIMUM" })
    expect((await loadAudit(lot.id)).verdict).toBe("intact")
  })

  it("many simultaneous bids keep seq continuous and the chain intact", async () => {
    const lot = await createLot(auctioneer.id, { startingBidCents: 1_000 })
    const others = await Promise.all(
      Array.from({ length: 6 }, () => createUser({ balanceCents: 1_000_000 })),
    )

    await Promise.allSettled(
      others.map((user, index) => bid(lot.id, user, 1_000 + index * 500)),
    )

    const rows = await db
      .select({ seq: bids.seq })
      .from(bids)
      .where(eq(bids.lotId, lot.id))
      .orderBy(asc(bids.seq))
    expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1))
    expect(rows.length).toBeGreaterThan(0)
    expect((await loadAudit(lot.id)).verdict).toBe("intact")
  })
})

describe("stored chain", () => {
  it("stays intact after several bids", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000, inLot(minutes(1)))
    await bid(lot.id, bruno, 10_500, inLot(minutes(2)))
    await bid(lot.id, ana, 11_000, inLot(minutes(3)))

    const audit = await loadAudit(lot.id)
    expect(audit.verdict).toBe("intact")
    expect(audit.bids).toHaveLength(3)
  })

  it("flags tampering done directly in the database", async () => {
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, ana, 10_000, inLot(minutes(1)))
    await bid(lot.id, bruno, 10_500, inLot(minutes(2)))

    await db.update(bids).set({ amountCents: 10_001 }).where(eq(bids.seq, 1))

    const audit = await loadAudit(lot.id)
    expect(audit.verdict).toBe("tampered")
    expect(audit.firstInvalidSeq).toBe(1)
  })
})
