import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { buildApp } from "../app.js"
import { placeBid } from "../bids/service.js"
import { db } from "../db/client.js"
import { lots, users } from "../db/schema.js"
import { settleLot } from "../settlement/service.js"
import { signUp as register } from "../test/auth.js"
import {
  addMs,
  createLot,
  createUser,
  minutes,
  resetDb,
  T0,
} from "../test/factories.js"

const app = buildApp()

beforeAll(() => app.ready())
afterAll(() => app.close())
beforeEach(resetDb)

const listMine = (cookies?: { token: string }) =>
  app.inject({ method: "GET", url: "/api/bidder/lots", cookies })

const bid = (lotId: string, bidderId: string, amountCents: number, at = 10) =>
  placeBid({ lotId, bidderId, amountCents }, () => addMs(T0, minutes(at)))

const setBalance = (userId: string, balanceCents: number) =>
  db.update(users).set({ balanceCents }).where(eq(users.id, userId))

const AFTER_END = () => addMs(T0, minutes(61))

describe("GET /api/bidder/lots", () => {
  it("requires a bidder login", async () => {
    expect((await listMine()).statusCode).toBe(401)
    const auctioneer = await register(app, "auctioneer")
    expect((await listMine(auctioneer.cookies)).statusCode).toBe(403)
  })

  it("starts empty", async () => {
    const { cookies } = await register(app, "bidder")
    expect((await listMine(cookies)).json()).toEqual({
      lots: [],
      total: 0,
      counts: { all: 0, ongoing: 0, won: 0, lost: 0 },
    })
  })

  it("shows leading, outbid, won and lost, with the receipt only for the winner", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const me = await register(app, "bidder")
    const rival = await createUser({ balanceCents: 500_000 })
    await setBalance(me.id, 500_000)

    // leading and outbid: lots still open
    const leading = await createLot(auctioneer.id, { title: "Leading" })
    const outbid = await createLot(auctioneer.id, { title: "Outbid" })
    await bid(leading.id, me.id, 10_000)
    await bid(outbid.id, me.id, 10_000)
    await bid(outbid.id, rival.id, 11_000, 20)

    // won and lost: lots already settled
    const won = await createLot(auctioneer.id, { title: "Won" })
    const lost = await createLot(auctioneer.id, { title: "Lost" })
    await bid(won.id, me.id, 15_000)
    await bid(lost.id, me.id, 15_000)
    await bid(lost.id, rival.id, 16_000, 20)
    await settleLot(won.id, AFTER_END)
    await settleLot(lost.id, AFTER_END)

    // a lot I did not bid on does not show up
    await createLot(auctioneer.id, { title: "Someone else's" })

    const body = (await listMine(me.cookies)).json()
    const byTitle = Object.fromEntries(
      body.lots.map((l: { title: string }) => [l.title, l]),
    )

    expect(Object.keys(byTitle).sort()).toEqual([
      "Leading",
      "Lost",
      "Outbid",
      "Won",
    ])
    expect(byTitle.Leading).toMatchObject({
      state: "leading",
      myHighestBidCents: 10_000,
      receiptId: null,
    })
    expect(byTitle.Outbid).toMatchObject({
      state: "outbid",
      myHighestBidCents: 10_000,
      currentBidCents: 11_000,
      receiptId: null,
    })
    expect(byTitle.Won).toMatchObject({
      state: "won",
      myHighestBidCents: 15_000,
    })
    expect(byTitle.Won.receiptId).toEqual(expect.any(String))
    expect(byTitle.Lost).toMatchObject({ state: "lost", receiptId: null })
  })

  it("uses the user's highest bid on each lot", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const me = await register(app, "bidder")
    const rival = await createUser({ balanceCents: 500_000 })
    await setBalance(me.id, 500_000)
    const lot = await createLot(auctioneer.id)

    await bid(lot.id, me.id, 10_000, 10)
    await bid(lot.id, rival.id, 11_000, 20)
    await bid(lot.id, me.id, 12_000, 30)

    const [item] = (await listMine(me.cookies)).json().lots
    expect(item).toMatchObject({ myHighestBidCents: 12_000, state: "leading" })
  })

  it("does not mix in bids from other users", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const me = await register(app, "bidder")
    const rival = await createUser({ balanceCents: 500_000 })
    const lot = await createLot(auctioneer.id)
    await bid(lot.id, rival.id, 10_000)

    expect((await listMine(me.cookies)).json().lots).toEqual([])
  })
})

describe("GET /api/bidder/lots: filter and pagination", () => {
  const query = (cookies: { token: string }, params: string) =>
    app.inject({
      method: "GET",
      url: `/api/bidder/lots?${params}`,
      cookies,
    })
  const titles = (body: { lots: { title: string }[] }) =>
    body.lots.map((l) => l.title)

  // 2 ongoing, 2 won, 1 lost and 1 cancelled
  async function mixed() {
    const auctioneer = await createUser({ role: "auctioneer" })
    const me = await register(app, "bidder")
    const rival = await createUser({ balanceCents: 500_000 })
    await setBalance(me.id, 500_000)
    // each lot's end time sets the list order (latest first)
    const make = (title: string, hoursToEnd: number) =>
      createLot(auctioneer.id, {
        title,
        endsAt: addMs(T0, minutes(60 + hoursToEnd)),
      })

    const ongoingA = await make("Ongoing A", 6)
    const ongoingB = await make("Ongoing B", 5)
    const wonA = await make("Won A", 4)
    const wonB = await make("Won B", 3)
    const lost = await make("Lost", 2)
    const cancelled = await make("Cancelled", 1)

    for (const lot of [ongoingA, ongoingB, wonA, wonB, lost, cancelled]) {
      await bid(lot.id, me.id, 10_000)
    }
    await bid(lost.id, rival.id, 11_000, 20)
    for (const lot of [wonA, wonB, lost]) {
      await settleLot(lot.id, () => addMs(T0, minutes(60 + 24 * 60)))
    }
    await db
      .update(lots)
      .set({ cancelledAt: T0 })
      .where(eq(lots.id, cancelled.id))
    return me
  }

  it("filters in the database and the total follows the filter", async () => {
    const me = await mixed()
    const won = (await query(me.cookies, "filter=won")).json()
    expect(titles(won).sort()).toEqual(["Won A", "Won B"])
    expect(won.total).toBe(2)

    const ongoing = (await query(me.cookies, "filter=ongoing")).json()
    expect(titles(ongoing).sort()).toEqual(["Ongoing A", "Ongoing B"])
    expect(ongoing.total).toBe(2)

    const lost = (await query(me.cookies, "filter=lost")).json()
    expect(titles(lost)).toEqual(["Lost"])

    const all = (await query(me.cookies, "filter=all")).json()
    expect(all.total).toBe(6)
  })

  it("the counts cover all lots, whatever the filter and page", async () => {
    const me = await mixed()
    const counts = { all: 6, ongoing: 2, won: 2, lost: 1 }
    for (const params of [
      "filter=won",
      "limit=1&offset=3",
      "filter=lost&limit=1",
    ]) {
      expect((await query(me.cookies, params)).json().counts).toEqual(counts)
    }
  })

  it("pages from the lot that ends latest to the one that ends earliest", async () => {
    const me = await mixed()
    const first = (await query(me.cookies, "limit=4&offset=0")).json()
    const second = (await query(me.cookies, "limit=4&offset=4")).json()
    expect(titles(first)).toEqual(["Ongoing A", "Ongoing B", "Won A", "Won B"])
    expect(titles(second)).toEqual(["Lost", "Cancelled"])
    expect(first.total).toBe(6)
  })

  it("the highest bid is right on the page items", async () => {
    const me = await mixed()
    const page = (await query(me.cookies, "limit=1&offset=0")).json()
    expect(page.lots[0]).toMatchObject({
      title: "Ongoing A",
      myHighestBidCents: 10_000,
    })
  })

  it("rejects an unknown filter and invalid limits", async () => {
    const me = await register(app, "bidder")
    for (const params of ["filter=x", "limit=0", "limit=101", "offset=-1"]) {
      expect((await query(me.cookies, params)).statusCode).toBe(400)
    }
  })
})
