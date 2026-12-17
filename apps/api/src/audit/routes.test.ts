import { sql } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { buildApp } from "../app.js"
import { placeBid } from "../bids/service.js"
import { db } from "../db/client.js"
import { cancelLot } from "../lots/service.js"
import { settleLot } from "../settlement/service.js"
import {
  addMs,
  createLot,
  createUser,
  minutes,
  resetDb,
  T0,
} from "../test/factories.js"
import { chain } from "./index.js"

const app = buildApp()

beforeAll(() => app.ready())
afterAll(() => app.close())
beforeEach(resetDb)

const audit = async (lotId: string) =>
  app.inject({ method: "GET", url: `/api/lots/${lotId}/audit` })

const run = async (...statements: string[]) => {
  for (const statement of statements) await db.execute(sql.raw(statement))
}

// Lot with three bids: Ana 100, Bruno 105, Ana 110.
async function lotWithBids() {
  const auctioneer = await createUser({
    role: "auctioneer",
    name: "Secret Auctioneer",
    email: "secret.auctioneer@example.com",
  })
  const ana = await createUser({
    name: "Ana Secret",
    email: "ana.secret@example.com",
    balanceCents: 100_000,
  })
  const bruno = await createUser({ balanceCents: 100_000 })
  const lot = await createLot(auctioneer.id, { title: "Black Lotus" })
  const bid = (user: { id: string }, amountCents: number, at: number) =>
    placeBid({ lotId: lot.id, bidderId: user.id, amountCents }, () =>
      addMs(T0, minutes(at)),
    )
  await bid(ana, 10_000, 10)
  await bid(bruno, 10_500, 20)
  await bid(ana, 11_000, 30)
  return { lot, ana, bruno, auctioneer }
}

describe("GET /api/lots/:id/audit: intact lot", () => {
  it("is public and shows the full history as intact", async () => {
    const { lot, ana, bruno } = await lotWithBids()
    const response = await audit(lot.id)

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      lotId: lot.id,
      title: "Black Lotus",
      status: "ended",
      verdict: "intact",
      firstInvalidSeq: null,
      fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/),
      issues: [],
      chainVersion: 2,
      originalEndsAt: addMs(T0, minutes(60)).toISOString(),
      endsAt: addMs(T0, minutes(60)).toISOString(),
      bids: [
        {
          seq: 1,
          pseudonym: chain.pseudonym(lot.id, ana.id),
          amountCents: 10_000,
          createdAt: addMs(T0, minutes(10)).toISOString(),
          valid: true,
          extendedEndsAt: null,
        },
        {
          seq: 2,
          pseudonym: chain.pseudonym(lot.id, bruno.id),
          amountCents: 10_500,
          createdAt: addMs(T0, minutes(20)).toISOString(),
          valid: true,
          extendedEndsAt: null,
        },
        {
          seq: 3,
          pseudonym: chain.pseudonym(lot.id, ana.id),
          amountCents: 11_000,
          createdAt: addMs(T0, minutes(30)).toISOString(),
          valid: true,
          extendedEndsAt: null,
        },
      ],
    })
  })

  it("identifies bidders without exposing personal data", async () => {
    const { lot, ana, bruno, auctioneer } = await lotWithBids()
    const raw = (await audit(lot.id)).body

    for (const secret of [
      "Ana Secret",
      "ana.secret",
      "Secret Auctioneer",
      "secret.auctioneer",
      ana.id,
      bruno.id,
      auctioneer.id,
    ]) {
      expect(raw).not.toContain(secret)
    }
  })

  it("the fingerprint is the current head of the chain and changes with every bid", async () => {
    const { lot, bruno } = await lotWithBids()
    const before = (await audit(lot.id)).json().fingerprint
    await placeBid(
      { lotId: lot.id, bidderId: bruno.id, amountCents: 11_500 },
      () => addMs(T0, minutes(40)),
    )
    const after = (await audit(lot.id)).json().fingerprint
    expect(after).not.toBe(before)
  })

  it("a lot with no bids is intact", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id)
    const body = (await audit(lot.id)).json()
    expect(body).toMatchObject({ verdict: "intact", bids: [], issues: [] })
  })

  it("a cancelled lot can also be audited", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id)
    await cancelLot(lot.id, auctioneer.id, {}, T0)
    const body = (await audit(lot.id)).json()
    expect(body).toMatchObject({ status: "cancelled", verdict: "intact" })
  })

  it("stays intact after settlement", async () => {
    const { lot } = await lotWithBids()
    await settleLot(lot.id, () => addMs(T0, minutes(61)))
    const body = (await audit(lot.id)).json()
    expect(body).toMatchObject({ status: "ended", verdict: "intact" })
  })

  it("answers 404 and 400", async () => {
    const missing = await audit("00000000-0000-4000-8000-000000000000")
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe("NOT_FOUND")
    expect((await audit("not-a-uuid")).statusCode).toBe(400)
  })
})

// The same SQL commands the README hands to the reviewer.
describe("GET /api/lots/:id/audit: tampering directly in the database", () => {
  it("bid amount changed", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE bids SET amount_cents = amount_cents + 100 WHERE lot_id = '${lot.id}' AND seq = 1`,
    )

    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.firstInvalidSeq).toBe(1)
    expect(body.bids.map((b: { valid: boolean }) => b.valid)).toEqual([
      false,
      true,
      true,
    ])
  })

  it("last bid deleted", async () => {
    const { lot } = await lotWithBids()
    await run(
      `DELETE FROM bids WHERE lot_id = '${lot.id}' AND seq = (SELECT max(seq) FROM bids WHERE lot_id = '${lot.id}')`,
    )

    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("truncated")
    expect(body.firstInvalidSeq).toBeNull()
    expect(body.bids).toHaveLength(2)
    expect(body.issues).toEqual(
      expect.arrayContaining(["COUNT_MISMATCH", "HEAD_MISMATCH"]),
    )
  })

  it("fake bid inserted", async () => {
    const { lot } = await lotWithBids()
    await run(
      `INSERT INTO bids (lot_id, bidder_id, seq, amount_cents, created_at, mac)
       SELECT lot_id, bidder_id, seq + 1, amount_cents + 1000, now(), repeat('0', 64)
       FROM bids WHERE lot_id = '${lot.id}' ORDER BY seq DESC LIMIT 1`,
    )

    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.firstInvalidSeq).toBe(4)
    expect(body.bids).toHaveLength(4)
  })

  it("seq swapped between two bids", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE bids SET seq = 99 WHERE lot_id = '${lot.id}' AND seq = 1`,
      `UPDATE bids SET seq = 1 WHERE lot_id = '${lot.id}' AND seq = 2`,
      `UPDATE bids SET seq = 2 WHERE lot_id = '${lot.id}' AND seq = 99`,
    )

    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.firstInvalidSeq).toBe(1)
  })

  it("bid removed from the middle", async () => {
    const { lot } = await lotWithBids()
    await run(`DELETE FROM bids WHERE lot_id = '${lot.id}' AND seq = 2`)

    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.firstInvalidSeq).toBe(3)
  })

  it("a bid's bidder swapped", async () => {
    const { lot, bruno } = await lotWithBids()
    await run(
      `UPDATE bids SET bidder_id = '${bruno.id}' WHERE lot_id = '${lot.id}' AND seq = 1`,
    )
    expect((await audit(lot.id)).json().firstInvalidSeq).toBe(1)
  })

  it("a bid's time changed", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE bids SET created_at = created_at + interval '1 second' WHERE lot_id = '${lot.id}' AND seq = 2`,
    )
    expect((await audit(lot.id)).json().firstInvalidSeq).toBe(2)
  })

  it("a bid's mac edited", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE bids SET mac = repeat('a', 64) WHERE lot_id = '${lot.id}' AND seq = 2`,
    )
    expect((await audit(lot.id)).json().firstInvalidSeq).toBe(2)
  })

  it("current bid or lot leader changed", async () => {
    const { lot, bruno } = await lotWithBids()
    await run(
      `UPDATE lots SET current_bid_cents = 999999 WHERE id = '${lot.id}'`,
    )
    let body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.issues).toEqual(["LOT_STATE_MISMATCH"])
    expect(body.bids.every((b: { valid: boolean }) => b.valid)).toBe(true)

    await run(
      `UPDATE lots SET current_bid_cents = 11000, leader_id = '${bruno.id}' WHERE id = '${lot.id}'`,
    )
    body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.issues).toEqual(["LOT_STATE_MISMATCH"])
  })

  it("starting bid or increment changed after the bids", async () => {
    const { lot } = await lotWithBids()
    await run(`UPDATE lots SET starting_bid_cents = 1 WHERE id = '${lot.id}'`)
    expect((await audit(lot.id)).json()).toMatchObject({
      verdict: "tampered",
      firstInvalidSeq: 1,
    })
  })

  it("lot start changed, even with no bids", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const lot = await createLot(auctioneer.id)
    await run(
      `UPDATE lots SET starts_at = starts_at - interval '1 hour' WHERE id = '${lot.id}'`,
    )
    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.issues).toContain("HEAD_MISMATCH")
  })

  it("head_mac and bid_count rewritten to hide the removal", async () => {
    const { lot } = await lotWithBids()
    await run(
      `DELETE FROM bids WHERE lot_id = '${lot.id}' AND seq = 3`,
      `UPDATE lots SET bid_count = 2, head_mac = repeat('b', 64), current_bid_cents = 10500, leader_id = (SELECT bidder_id FROM bids WHERE lot_id = '${lot.id}' AND seq = 2) WHERE id = '${lot.id}'`,
    )
    expect((await audit(lot.id)).json().verdict).toBe("tampered")
  })

  it("the fingerprint changes when head_mac is touched", async () => {
    const { lot } = await lotWithBids()
    const before = (await audit(lot.id)).json().fingerprint
    await run(
      `UPDATE lots SET head_mac = repeat('c', 64) WHERE id = '${lot.id}'`,
    )
    const body = (await audit(lot.id)).json()
    expect(body.fingerprint).not.toBe(before)
    expect(body.verdict).toBe("tampered")
  })

  it("a lot that is settled and then tampered with is also detected", async () => {
    const { lot } = await lotWithBids()
    await settleLot(lot.id, () => addMs(T0, minutes(61)))
    await run(
      `UPDATE bids SET amount_cents = amount_cents + 100 WHERE lot_id = '${lot.id}' AND seq = 3`,
    )
    expect((await audit(lot.id)).json()).toMatchObject({
      verdict: "tampered",
      firstInvalidSeq: 3,
    })
  })
})

describe("GET /api/lots/:id/audit: end time, cancellation and settlement (chain v2)", () => {
  it("changing ends_at is detected", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE lots SET ends_at = ends_at + interval '1 day' WHERE id = '${lot.id}'`,
    )
    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.issues).toContain("HEAD_MISMATCH")
    expect(body.issues).toContain("ENDS_AT_MISMATCH")
  })

  it("changing original_ends_at is detected from bid #1", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE lots SET original_ends_at = original_ends_at + interval '1 day' WHERE id = '${lot.id}'`,
    )
    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.firstInvalidSeq).toBe(1)
  })

  it("clearing cancelled_at on a cancelled lot is detected", async () => {
    const { lot, auctioneer } = await lotWithBids()
    // lot still live: cancel through the service, as the API does
    await cancelLot(lot.id, auctioneer.id, { confirmBids: true }, T0)
    expect((await audit(lot.id)).json().verdict).toBe("intact")

    await run(`UPDATE lots SET cancelled_at = NULL WHERE id = '${lot.id}'`)
    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.issues).toEqual(["HEAD_MISMATCH"])
  })

  it("filling settled_at without settling is detected", async () => {
    const { lot } = await lotWithBids()
    await run(`UPDATE lots SET settled_at = now() WHERE id = '${lot.id}'`)
    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("tampered")
    expect(body.issues).toEqual(["HEAD_MISMATCH"])
  })

  it("clearing settled_at on a settled lot is detected", async () => {
    const { lot } = await lotWithBids()
    await settleLot(lot.id, () => addMs(T0, minutes(61)))
    expect((await audit(lot.id)).json().verdict).toBe("intact")

    await run(`UPDATE lots SET settled_at = NULL WHERE id = '${lot.id}'`)
    expect((await audit(lot.id)).json().verdict).toBe("tampered")
  })

  it("changing the end time stored on a bid invalidates that bid", async () => {
    const { lot } = await lotWithBids()
    await run(
      `UPDATE bids SET ends_at_after = ends_at_after + interval '1 hour' WHERE lot_id = '${lot.id}' AND seq = 2`,
    )
    expect((await audit(lot.id)).json().firstInvalidSeq).toBe(2)
  })

  it("shows which bid extended the end time", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const ana = await createUser({ balanceCents: 100_000 })
    const lot = await createLot(auctioneer.id)
    // 1 minute before the end: anti-sniping pushes the end to 2 min later
    const at = addMs(T0, minutes(59))
    await placeBid(
      { lotId: lot.id, bidderId: ana.id, amountCents: 10_000 },
      () => at,
    )
    const body = (await audit(lot.id)).json()
    expect(body.verdict).toBe("intact")
    expect(body.bids[0].extendedEndsAt).toBe(
      addMs(at, minutes(2)).toISOString(),
    )
    expect(body.endsAt).toBe(body.bids[0].extendedEndsAt)

    // undoing the extension on the lot is detected
    await run(
      `UPDATE lots SET ends_at = original_ends_at WHERE id = '${lot.id}'`,
    )
    expect((await audit(lot.id)).json().verdict).toBe("tampered")
  })
})

describe("GET /api/lots/:id/audit: chain v1 lots", () => {
  it("a v1 lot stays intact and its end time is outside the chain", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const ana = await createUser({ balanceCents: 100_000 })
    const lot = await createLot(auctioneer.id, { chainVersion: 1 })
    await placeBid(
      { lotId: lot.id, bidderId: ana.id, amountCents: 10_000 },
      () => addMs(T0, minutes(10)),
    )
    const body = (await audit(lot.id)).json()
    expect(body).toMatchObject({ verdict: "intact", chainVersion: 1 })
    expect(body.bids[0].extendedEndsAt).toBeNull()

    // v1 limit: changing the end time is not detected
    await run(
      `UPDATE lots SET ends_at = ends_at + interval '1 day' WHERE id = '${lot.id}'`,
    )
    expect((await audit(lot.id)).json().verdict).toBe("intact")
  })

  it("bids and settlement on a v1 lot follow the old formula", async () => {
    const auctioneer = await createUser({ role: "auctioneer" })
    const ana = await createUser({ balanceCents: 100_000 })
    const lot = await createLot(auctioneer.id, { chainVersion: 1 })
    await placeBid(
      { lotId: lot.id, bidderId: ana.id, amountCents: 10_000 },
      () => addMs(T0, minutes(10)),
    )
    await settleLot(lot.id, () => addMs(T0, minutes(61)))
    expect((await audit(lot.id)).json().verdict).toBe("intact")
  })
})
