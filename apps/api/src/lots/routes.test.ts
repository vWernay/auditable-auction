import { asc, eq } from "drizzle-orm"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { buildApp } from "../app.js"
import { chain } from "../audit/index.js"
import { placeBid } from "../bids/service.js"
import { db } from "../db/client.js"
import { bids, lots, receipts, users } from "../db/schema.js"
import { settleLot } from "../settlement/service.js"
import { signUp as register } from "../test/auth.js"
import {
  addMs,
  createLot,
  createUser,
  minutes,
  resetDb,
} from "../test/factories.js"
import { cancelLot } from "./service.js"

const app = buildApp()
const signUp = (role: "bidder" | "auctioneer", email?: string) =>
  register(app, role, email)

beforeAll(() => app.ready())
afterAll(() => app.close())
beforeEach(resetDb)
afterEach(() => vi.unstubAllGlobals())

type Cookies = { token: string }

const NOW = () => new Date()
const hours = (n: number) => n * minutes(60)

const live = (overrides = {}) => ({
  startsAt: addMs(NOW(), -hours(1)),
  endsAt: addMs(NOW(), hours(1)),
  ...overrides,
})
const scheduled = (overrides = {}) => ({
  startsAt: addMs(NOW(), hours(1)),
  endsAt: addMs(NOW(), hours(2)),
  ...overrides,
})
const ended = (overrides = {}) => ({
  startsAt: addMs(NOW(), -hours(2)),
  endsAt: addMs(NOW(), -hours(1)),
  ...overrides,
})

const cardJson = (id: string) => ({
  id,
  name: "Lightning Bolt",
  set_name: "Alpha",
  rarity: "common",
  artist: "Christopher Rush",
  type_line: "Instant",
  released_at: "1993-08-05",
  prices: { usd: "100.00", eur: null },
  image_uris: { normal: "https://cards.scryfall.io/normal/front/bolt.jpg" },
})

function stubScryfall() {
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(cardJson(String(url).split("/").pop() as string)),
  )
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

let cardCounter = 0
// Each test uses a new id, because the Scryfall client caches results.
const newCardId = () =>
  `00000000-0000-4000-8000-${String(++cardCounter).padStart(12, "0")}`

const iso = (date: Date) => date.toISOString()

const createBody = (overrides: Record<string, unknown> = {}) => ({
  scryfallId: newCardId(),
  startingBidCents: 10_000,
  minIncrementCents: 500,
  startsAt: iso(addMs(NOW(), hours(1))),
  endsAt: iso(addMs(NOW(), hours(2))),
  ...overrides,
})

const postLot = (cookies: Cookies | undefined, payload: object) =>
  app.inject({ method: "POST", url: "/api/lots", cookies, payload })

const getJson = async (url: string, cookies?: Cookies) =>
  app.inject({ method: "GET", url, cookies })

describe("POST /api/lots", () => {
  it("requires an auctioneer login", async () => {
    expect((await postLot(undefined, createBody())).statusCode).toBe(401)
    const { cookies } = await signUp("bidder")
    expect((await postLot(cookies, createBody())).statusCode).toBe(403)
  })

  it("creates the lot with a copy of the card", async () => {
    stubScryfall()
    const { id, cookies } = await signUp("auctioneer")
    const body = createBody()
    const response = await postLot(cookies, body)

    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({
      title: "Lightning Bolt",
      imageUrl: "https://cards.scryfall.io/normal/front/bolt.jpg",
      status: "scheduled",
      startingBidCents: 10_000,
      minNextBidCents: 10_000,
      bidCount: 0,
      currentBidCents: null,
      attributes: {
        set: "Alpha",
        rarity: "common",
        artist: "Christopher Rush",
        refPriceUsd: "100.00",
      },
    })

    const [saved] = await db.select().from(lots)
    expect(saved.auctioneerId).toBe(id)
    expect(saved.scryfallId).toBe(body.scryfallId)
    expect(saved.originalEndsAt).toEqual(saved.endsAt)
  })

  it("stores an initial head_mac that the audit accepts", async () => {
    stubScryfall()
    const { cookies } = await signUp("auctioneer")
    await postLot(cookies, createBody())

    const [saved] = await db.select().from(lots)
    expect(chain.verify(saved, []).verdict).toBe("intact")
  })

  it("accepts starting now, with a small tolerance", async () => {
    stubScryfall()
    const { cookies } = await signUp("auctioneer")
    const response = await postLot(
      cookies,
      createBody({ startsAt: iso(addMs(NOW(), -30_000)) }),
    )
    expect(response.statusCode).toBe(201)
    expect(response.json().status).toBe("live")
  })

  it("rejects a start in the past and an end before the start, without calling Scryfall", async () => {
    const fetchMock = stubScryfall()
    const { cookies } = await signUp("auctioneer")

    const past = await postLot(
      cookies,
      createBody({ startsAt: iso(addMs(NOW(), -minutes(5))) }),
    )
    expect(past.statusCode).toBe(422)
    expect(past.json().error.code).toBe("INVALID_SCHEDULE")

    const inverted = await postLot(
      cookies,
      createBody({
        startsAt: iso(addMs(NOW(), hours(2))),
        endsAt: iso(addMs(NOW(), hours(1))),
      }),
    )
    expect(inverted.statusCode).toBe(422)
    expect(inverted.json().error.code).toBe("INVALID_SCHEDULE")

    const equal = iso(addMs(NOW(), hours(1)))
    const same = await postLot(
      cookies,
      createBody({ startsAt: equal, endsAt: equal }),
    )
    expect(same.statusCode).toBe(422)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ["zero starting bid", { startingBidCents: 0 }],
    ["negative increment", { minIncrementCents: -1 }],
    ["decimal bid", { startingBidCents: 10.5 }],
    ["date not in ISO format", { startsAt: "tomorrow" }],
    ["empty card", { scryfallId: "" }],
  ])("validates the body: %s", async (_name, override) => {
    const { cookies } = await signUp("auctioneer")
    const response = await postLot(cookies, createBody(override))
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe("VALIDATION_ERROR")
  })

  it("answers 503 and creates nothing when Scryfall is down", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed")
      }),
    )
    const { cookies } = await signUp("auctioneer")
    const response = await postLot(cookies, createBody())

    expect(response.statusCode).toBe(503)
    expect(response.json().error.code).toBe("EXTERNAL_API_UNAVAILABLE")
    expect(await db.select().from(lots)).toHaveLength(0)
  })

  it("answers 404 for a card that does not exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({}, { status: 404 })),
    )
    const { cookies } = await signUp("auctioneer")
    const response = await postLot(cookies, createBody())
    expect(response.statusCode).toBe(404)
  })

  it("catalog, lot page and bidding keep working when Scryfall is down", async () => {
    stubScryfall()
    const { cookies } = await signUp("auctioneer")
    const created = await postLot(
      cookies,
      createBody({ startsAt: iso(addMs(NOW(), -10_000)) }),
    )
    const lotId = created.json().id

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed")
      }),
    )
    const list = await getJson("/api/lots?status=live")
    const room = await getJson(`/api/lots/${lotId}`)
    expect(list.statusCode).toBe(200)
    expect(list.json().items).toHaveLength(1)
    expect(room.statusCode).toBe(200)
    expect(room.json().title).toBe("Lightning Bolt")

    const bidder = await createUser({ balanceCents: 50_000 })
    const bid = await placeBid({
      lotId,
      bidderId: bidder.id,
      amountCents: 10_000,
    })
    expect(bid.bid.seq).toBe(1)
  })
})

describe("GET /api/lots", () => {
  async function seed() {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = (title: string, window: object, extra = {}) =>
      createLot(auctioneer.id, { title, ...window, ...extra })
    return { auctioneer, lot }
  }

  it("is public and separates live, scheduled and ended", async () => {
    const { lot } = await seed()
    await lot("Live", live())
    await lot("Scheduled", scheduled())
    await lot("Ended", ended())

    const titles = async (status?: string) =>
      (await getJson(`/api/lots${status ? `?status=${status}` : ""}`))
        .json()
        .items.map((i: { title: string }) => i.title)

    expect(await titles("live")).toEqual(["Live"])
    expect(await titles("scheduled")).toEqual(["Scheduled"])
    expect(await titles("ended")).toEqual(["Ended"])
    expect((await titles()).sort()).toEqual(["Ended", "Live", "Scheduled"])
  })

  it("never shows cancelled lots", async () => {
    const { lot } = await seed()
    await lot("Cancelled live", live(), { cancelledAt: NOW() })
    await lot("Cancelled scheduled", scheduled(), { cancelledAt: NOW() })
    await lot("Cancelled ended", ended(), { cancelledAt: NOW() })
    await lot("Normal", live())

    for (const status of [
      "",
      "?status=live",
      "?status=scheduled",
      "?status=ended",
    ]) {
      const items = (await getJson(`/api/lots${status}`)).json().items
      expect(items.map((i: { title: string }) => i.title)).not.toContain(
        "Cancelled live",
      )
      expect(
        items.every((i: { status: string }) => i.status !== "cancelled"),
      ).toBe(true)
    }
  })

  it("orders live by the nearest end and ended by the most recent", async () => {
    const { lot } = await seed()
    await lot("Ends later", live({ endsAt: addMs(NOW(), hours(3)) }))
    await lot("Ends earlier", live({ endsAt: addMs(NOW(), minutes(10)) }))
    await lot(
      "Ended earlier",
      ended({
        startsAt: addMs(NOW(), -hours(6)),
        endsAt: addMs(NOW(), -hours(5)),
      }),
    )
    await lot("Ended later", ended({ endsAt: addMs(NOW(), -minutes(5)) }))

    const titles = async (status: string) =>
      (await getJson(`/api/lots?status=${status}`))
        .json()
        .items.map((i: { title: string }) => i.title)
    expect(await titles("live")).toEqual(["Ends earlier", "Ends later"])
    expect(await titles("ended")).toEqual(["Ended later", "Ended earlier"])
  })

  it("paginates and reports the total", async () => {
    const { lot } = await seed()
    for (const n of [1, 2, 3])
      await lot(`Lot ${n}`, live({ endsAt: addMs(NOW(), hours(n)) }))

    const first = (await getJson("/api/lots?status=live&limit=2")).json()
    expect(first.total).toBe(3)
    expect(first.items).toHaveLength(2)
    const second = (
      await getJson("/api/lots?status=live&limit=2&offset=2")
    ).json()
    expect(second.items.map((i: { title: string }) => i.title)).toEqual([
      "Lot 3",
    ])
  })

  it("searches by title and by set, case-insensitive", async () => {
    const { lot } = await seed()
    await lot("Lightning Bolt", live(), { attributes: { set: "Alpha" } })
    await lot("Black Lotus", live(), { attributes: { set: "Beta" } })

    const titles = async (q: string) =>
      (await getJson(`/api/lots?q=${encodeURIComponent(q)}`))
        .json()
        .items.map((i: { title: string }) => i.title)
    expect(await titles("bolt")).toEqual(["Lightning Bolt"])
    expect(await titles("LOTUS")).toEqual(["Black Lotus"])
    expect(await titles("beta")).toEqual(["Black Lotus"])
    expect(await titles("nonexistent")).toEqual([])
  })

  it("treats % and _ in the search as plain text", async () => {
    const { lot } = await seed()
    await lot("100% Bolt", live())
    await lot("Other", live())

    const count = async (q: string) =>
      (await getJson(`/api/lots?q=${encodeURIComponent(q)}`)).json().total
    expect(await count("100%")).toBe(1)
    expect(await count("%")).toBe(1)
    expect(await count("_")).toBe(0)
  })

  it("validates the parameters", async () => {
    expect((await getJson("/api/lots?status=bogus")).statusCode).toBe(400)
    expect((await getJson("/api/lots?limit=0")).statusCode).toBe(400)
    expect((await getJson("/api/lots?limit=101")).statusCode).toBe(400)
    expect((await getJson("/api/lots?offset=-1")).statusCode).toBe(400)
  })
})

describe("GET /api/lots/:id", () => {
  it("is public and shows bids only by pseudonym", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id, live())
    const bidder = await createUser({
      name: "John Secret",
      email: "john.secret@example.com",
      balanceCents: 100_000,
    })
    await placeBid({ lotId: lot.id, bidderId: bidder.id, amountCents: 10_000 })

    const response = await getJson(`/api/lots/${lot.id}`)
    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.bids).toEqual([
      {
        seq: 1,
        pseudonym: chain.pseudonym(lot.id, bidder.id),
        amountCents: 10_000,
        createdAt: expect.any(String),
      },
    ])
    expect(body).toMatchObject({
      status: "live",
      currentBidCents: 10_000,
      minNextBidCents: 10_500,
      bidCount: 1,
      myPseudonym: null,
    })
    expect(Date.parse(body.serverNow)).toBeGreaterThan(Date.now() - 5_000)

    const raw = response.body
    expect(raw).not.toContain("John")
    expect(raw).not.toContain("john.secret")
    expect(raw).not.toContain(bidder.id)
  })

  it("returns the pseudonym of whoever is logged in", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id, live())
    const { id, cookies } = await signUp("bidder")

    const body = (await getJson(`/api/lots/${lot.id}`, cookies)).json()
    expect(body.myPseudonym).toBe(chain.pseudonym(lot.id, id))
  })

  it("ignores an invalid cookie instead of rejecting it", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id, live())
    const response = await getJson(`/api/lots/${lot.id}`, { token: "garbage" })
    expect(response.statusCode).toBe(200)
    expect(response.json().myPseudonym).toBeNull()
  })

  it("shows the cancelled lot as cancelled", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id, {
      ...live(),
      cancelledAt: NOW(),
    })
    const response = await getJson(`/api/lots/${lot.id}`)
    expect(response.statusCode).toBe(200)
    expect(response.json().status).toBe("cancelled")
  })

  it("answers 404 and 400", async () => {
    const missing = await getJson(
      "/api/lots/00000000-0000-4000-8000-000000000000",
    )
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe("NOT_FOUND")
    expect((await getJson("/api/lots/not-a-uuid")).statusCode).toBe(400)
  })
})

describe("POST /api/lots/:id/cancel", () => {
  const cancel = (id: string, cookies?: Cookies) =>
    app.inject({ method: "POST", url: `/api/lots/${id}/cancel`, cookies })

  it("cancels a lot with no bids and it disappears from the catalog", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const lot = await createLot(id, live())

    const response = await cancel(lot.id, cookies)
    expect(response.statusCode).toBe(200)
    expect(response.json().status).toBe("cancelled")
    expect((await getJson("/api/lots?status=live")).json().total).toBe(0)
  })

  it("once cancelled, the lot rejects bids", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const lot = await createLot(id, live())
    await cancel(lot.id, cookies)

    const bidder = await createUser({ balanceCents: 50_000 })
    await expect(
      placeBid({ lotId: lot.id, bidderId: bidder.id, amountCents: 10_000 }),
    ).rejects.toMatchObject({ code: "LOT_CANCELLED" })
  })

  it("is idempotent", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const lot = await createLot(id, live())
    await cancel(lot.id, cookies)
    const again = await cancel(lot.id, cookies)
    expect(again.statusCode).toBe(200)
    expect(again.json().status).toBe("cancelled")
  })

  it("with bids, requires confirmation and the message says how many", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const lot = await createLot(id, live())
    const bidder = await createUser({ balanceCents: 50_000 })
    await placeBid({ lotId: lot.id, bidderId: bidder.id, amountCents: 10_000 })

    const response = await cancel(lot.id, cookies)
    expect(response.statusCode).toBe(409)
    expect(response.json().error.code).toBe("LOT_HAS_BIDS")
    expect(response.json().error.message).toContain("1 bid.")
    const [saved] = await db.select().from(lots).where(eq(lots.id, lot.id))
    expect(saved.cancelledAt).toBeNull()
  })

  describe("with bids and confirmation", () => {
    const cancelConfirmed = (id: string, cookies: Cookies) =>
      app.inject({
        method: "POST",
        url: `/api/lots/${id}/cancel`,
        cookies,
        payload: { confirmBids: true },
      })

    // Ana leads the lot with $150.00 and has a $500.00 balance
    async function setup() {
      const { id, cookies } = await signUp("auctioneer")
      const lot = await createLot(id, live())
      const ana = await signUp("bidder")
      await db
        .update(users)
        .set({ balanceCents: 50_000 })
        .where(eq(users.id, ana.id))
      await placeBid({ lotId: lot.id, bidderId: ana.id, amountCents: 15_000 })
      return { lot, cookies, ana }
    }

    const wallet = async (cookies: Cookies) =>
      (await getJson("/api/wallet", cookies)).json()

    it("cancels and releases the committed amount, without touching the balance", async () => {
      const { lot, cookies, ana } = await setup()
      expect((await wallet(ana.cookies)).committedCents).toBe(15_000)

      const response = await cancelConfirmed(lot.id, cookies)
      expect(response.statusCode).toBe(200)
      expect(response.json().status).toBe("cancelled")

      expect(await wallet(ana.cookies)).toMatchObject({
        balanceCents: 50_000,
        committedCents: 0,
        availableCents: 50_000,
      })
    })

    it("the cancelled lot rejects bids and is not settled", async () => {
      const { lot, cookies, ana } = await setup()
      await cancelConfirmed(lot.id, cookies)

      await expect(
        placeBid({ lotId: lot.id, bidderId: ana.id, amountCents: 20_000 }),
      ).rejects.toMatchObject({ code: "LOT_CANCELLED" })

      const later = addMs(new Date(), hours(3))
      expect(await settleLot(lot.id, () => later)).toMatchObject({
        outcome: "skipped",
      })
      const [saved] = await db.select().from(lots).where(eq(lots.id, lot.id))
      expect(saved.settledAt).toBeNull()
      expect(await db.select().from(receipts)).toHaveLength(0)
    })

    it("the bid history is still auditable", async () => {
      const { lot, cookies } = await setup()
      await cancelConfirmed(lot.id, cookies)

      const audit = await getJson(`/api/lots/${lot.id}/audit`)
      expect(audit.statusCode).toBe(200)
      expect(audit.json()).toMatchObject({
        status: "cancelled",
        verdict: "intact",
      })
      expect(audit.json().bids).toHaveLength(1)
    })

    it("another auctioneer cannot cancel", async () => {
      const { lot } = await setup()
      const other = await signUp("auctioneer", "other@example.com")
      const response = await cancelConfirmed(lot.id, other.cookies)
      expect(response.statusCode).toBe(403)
    })
  })

  it("rejects an already settled lot", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const lot = await createLot(id, { ...ended(), settledAt: NOW() })
    const response = await cancel(lot.id, cookies)
    expect(response.statusCode).toBe(409)
    expect(response.json().error.code).toBe("LOT_ALREADY_SETTLED")
  })

  it("only the owner cancels", async () => {
    const owner = await createUser({ role: "auctioneer" })
    const lot = await createLot(owner.id, live())

    const other = await signUp("auctioneer", "other@example.com")
    const forbidden = await cancel(lot.id, other.cookies)
    expect(forbidden.statusCode).toBe(403)
    expect(forbidden.json().error.code).toBe("FORBIDDEN")

    const bidder = await signUp("bidder")
    expect((await cancel(lot.id, bidder.cookies)).statusCode).toBe(403)
    expect((await cancel(lot.id)).statusCode).toBe(401)
  })

  it("answers 404 for a lot that does not exist", async () => {
    const { cookies } = await signUp("auctioneer")
    const response = await cancel(
      "00000000-0000-4000-8000-000000000000",
      cookies,
    )
    expect(response.statusCode).toBe(404)
  })

  it("simultaneous cancellation and bid: only one of the two wins", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const bidder = await createUser({ balanceCents: 50_000 })

    for (let round = 0; round < 5; round++) {
      const lot = await createLot(auctioneer.id, live())
      const results = await Promise.allSettled([
        cancelLot(lot.id, auctioneer.id),
        placeBid({ lotId: lot.id, bidderId: bidder.id, amountCents: 10_000 }),
      ])
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)

      const [saved] = await db.select().from(lots).where(eq(lots.id, lot.id))
      const rows = await db
        .select()
        .from(bids)
        .where(eq(bids.lotId, lot.id))
        .orderBy(asc(bids.seq))
      if (saved.cancelledAt) expect(rows).toHaveLength(0)
      else expect(rows).toHaveLength(1)
    }
  })
})

describe("GET /api/auctioneer/lots", () => {
  const listMine = (cookies?: Cookies) =>
    app.inject({ method: "GET", url: "/api/auctioneer/lots", cookies })

  it("requires an auctioneer login", async () => {
    expect((await listMine()).statusCode).toBe(401)
    const { cookies } = await signUp("bidder")
    expect((await listMine(cookies)).statusCode).toBe(403)
  })

  it("lists only their own lots, including cancelled ones", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const other = await createUser({ role: "auctioneer" })
    await createLot(id, { title: "My normal", ...live() })
    await createLot(id, {
      title: "My cancelled",
      ...live(),
      cancelledAt: NOW(),
    })
    await createLot(other.id, { title: "Someone else's", ...live() })

    const body = (await listMine(cookies)).json()
    const titles = body.lots.map((l: { title: string }) => l.title).sort()
    expect(titles).toEqual(["My cancelled", "My normal"])
    const cancelled = body.lots.find(
      (l: { title: string }) => l.title === "My cancelled",
    )
    expect(cancelled.status).toBe("cancelled")
  })

  it("shows the result of each ended lot and the total received", async () => {
    const { id, cookies } = await signUp("auctioneer")
    const other = await createUser({ role: "auctioneer" })
    const winner = await createUser({ balanceCents: 100_000 })

    const sold = await createLot(id, {
      title: "Sold",
      ...ended(),
      bidCount: 2,
      settledAt: NOW(),
    })
    await createLot(id, { title: "No bids", ...ended() })
    await createLot(id, { title: "Waiting", ...ended(), bidCount: 1 })
    await createLot(id, { title: "Live", ...live() })
    const foreign = await createLot(other.id, {
      ...ended(),
      bidCount: 1,
      settledAt: NOW(),
    })

    await db.insert(receipts).values([
      {
        lotId: sold.id,
        winnerId: winner.id,
        amountCents: 25_000,
        chainMac: "x",
      },
      {
        lotId: foreign.id,
        winnerId: winner.id,
        amountCents: 99_000,
        chainMac: "x",
      },
    ])

    const body = (await listMine(cookies)).json()
    const result = (title: string) =>
      body.lots.find((l: { title: string }) => l.title === title).result

    expect(result("Sold")).toEqual({
      outcome: "sold",
      finalAmountCents: 25_000,
      receiptId: expect.any(String),
    })
    expect(result("No bids")).toEqual({
      outcome: "unsold",
      finalAmountCents: null,
      receiptId: null,
    })
    expect(result("Waiting").outcome).toBe("settling")
    expect(result("Live").outcome).toBeNull()
    expect(body.totalReceivedCents).toBe(25_000)
  })

  it("starts with a zero total", async () => {
    const { cookies } = await signUp("auctioneer")
    expect((await listMine(cookies)).json()).toEqual({
      lots: [],
      total: 0,
      counts: { open: 0, sold: 0 },
      totalReceivedCents: 0,
    })
  })

  describe("pagination", () => {
    const page = (cookies: Cookies, query: string) =>
      app.inject({
        method: "GET",
        url: `/api/auctioneer/lots?${query}`,
        cookies,
      })

    // five lots, from the newest (Lot 5) to the oldest (Lot 1)
    async function fiveLots(auctioneerId: string) {
      const lots = []
      for (let n = 1; n <= 5; n++) {
        lots.push(
          await createLot(auctioneerId, {
            title: `Lot ${n}`,
            ...live(),
            createdAt: addMs(NOW(), -hours(10 - n)),
          }),
        )
      }
      return lots
    }
    const titles = (body: { lots: { title: string }[] }) =>
      body.lots.map((l) => l.title)

    it("splits into pages, from the newest lot to the oldest", async () => {
      const { id, cookies } = await signUp("auctioneer")
      await fiveLots(id)

      const first = (await page(cookies, "limit=2&offset=0")).json()
      const second = (await page(cookies, "limit=2&offset=2")).json()
      const third = (await page(cookies, "limit=2&offset=4")).json()
      expect(titles(first)).toEqual(["Lot 5", "Lot 4"])
      expect(titles(second)).toEqual(["Lot 3", "Lot 2"])
      expect(titles(third)).toEqual(["Lot 1"])
      expect(first.total).toBe(5)
      expect(third.total).toBe(5)
      expect((await page(cookies, "limit=2&offset=10")).json().lots).toEqual([])
    })

    it("with no parameters returns the first page of 20", async () => {
      const { id, cookies } = await signUp("auctioneer")
      for (let n = 0; n < 22; n++) {
        await createLot(id, { ...live(), createdAt: addMs(NOW(), -n) })
      }
      const body = (await listMine(cookies)).json()
      expect(body.lots).toHaveLength(20)
      expect(body.total).toBe(22)
    })

    it("totals and counts cover all lots, not just the page", async () => {
      const { id, cookies } = await signUp("auctioneer")
      const winner = await createUser({ balanceCents: 100_000 })
      // the sold lot is the oldest, so it falls outside the first page
      const sold = await createLot(id, {
        title: "Sold",
        ...ended(),
        bidCount: 1,
        settledAt: NOW(),
        createdAt: addMs(NOW(), -hours(48)),
      })
      await db.insert(receipts).values({
        lotId: sold.id,
        winnerId: winner.id,
        amountCents: 30_000,
        chainMac: "x",
      })
      await createLot(id, { ...live(), createdAt: addMs(NOW(), -hours(2)) })
      await createLot(id, {
        ...scheduled(),
        createdAt: addMs(NOW(), -hours(1)),
      })
      await createLot(id, {
        ...live(),
        cancelledAt: NOW(),
        createdAt: addMs(NOW(), -hours(3)),
      })

      const body = (await page(cookies, "limit=1&offset=0")).json()
      expect(body.lots).toHaveLength(1)
      expect(body.total).toBe(4)
      expect(body.counts).toEqual({ open: 2, sold: 1 })
      expect(body.totalReceivedCents).toBe(30_000)
    })

    it("rejects limit and offset out of range", async () => {
      const { cookies } = await signUp("auctioneer")
      for (const query of ["limit=0", "limit=101", "offset=-1", "limit=x"]) {
        expect((await page(cookies, query)).statusCode).toBe(400)
      }
    })
  })
})
