import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  type BidData,
  type ChainBid,
  createChain,
  type LotState,
} from "./chain.js"

const SECRET = "a".repeat(64)
const chain = createChain(SECRET)

const LOT_ID = "11111111-1111-4111-8111-111111111111"
const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const BRUNO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

const ENDS_AT = new Date("2026-10-23T13:00:00.000Z")

const rulesFor = (chainVersion: number) => ({
  id: LOT_ID,
  startingBidCents: 10_000,
  minIncrementCents: 500,
  startsAt: new Date("2026-10-23T12:00:00.000Z"),
  originalEndsAt: ENDS_AT,
  chainVersion,
})

type NewBid = Omit<BidData, "seq">

/** Builds a lot and its chain the same way the bid transaction will. */
function buildLot(bids: NewBid[], version = 2) {
  const rules = rulesFor(version)
  let previousMac = chain.genesis(rules)
  let endsAt = ENDS_AT
  const chained: ChainBid[] = bids.map((bid, index) => {
    // on v2 each bid stores the resulting end time; without an extension, it is the previous end time
    endsAt = bid.endsAtAfter ?? endsAt
    const data = {
      ...bid,
      seq: index + 1,
      endsAtAfter: version >= 2 ? endsAt : null,
    }
    const mac = chain.bidMac(rules, data, previousMac)
    previousMac = mac
    return { ...data, mac }
  })
  const last = chained.at(-1)
  const lot: LotState = {
    ...rules,
    endsAt,
    cancelledAt: null,
    settledAt: null,
    bidCount: chained.length,
    headMac: chain.headMac(
      { ...rules, endsAt, cancelledAt: null, settledAt: null },
      chained.length,
      previousMac,
    ),
    currentBidCents: last?.amountCents ?? null,
    leaderId: last?.bidderId ?? null,
  }
  return { lot, bids: chained }
}

const at = (second: number) =>
  new Date(`2026-10-23T12:00:${String(second).padStart(2, "0")}.123Z`)

const threeBids = (version = 2) =>
  buildLot(
    [
      { bidderId: ANA, amountCents: 10_000, createdAt: at(10) },
      { bidderId: BRUNO, amountCents: 10_500, createdAt: at(20) },
      { bidderId: ANA, amountCents: 11_000, createdAt: at(30) },
    ],
    version,
  )

describe.each([1, 2])("chain.verify (v%i)", (version) => {
  it("accepts a lot with no bids", () => {
    const { lot, bids } = buildLot([], version)
    expect(lot.headMac).toBe(chain.initialHeadMac(rulesFor(version)))
    expect(chain.verify(lot, bids).verdict).toBe("intact")
  })

  it("accepts an intact chain", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify(lot, bids)
    expect(result).toEqual({
      verdict: "intact",
      firstInvalidSeq: null,
      bids: [
        { seq: 1, valid: true },
        { seq: 2, valid: true },
        { seq: 3, valid: true },
      ],
      issues: [],
    })
  })

  it("does not depend on the order the bids come back from the database", () => {
    const { lot, bids } = threeBids(version)
    expect(chain.verify(lot, [...bids].reverse()).verdict).toBe("intact")
  })

  it("detects a changed amount and flags only that bid", () => {
    const { lot, bids } = threeBids(version)
    bids[1] = { ...bids[1], amountCents: 10_501 }
    const result = chain.verify(lot, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(2)
    expect(result.bids.map((b) => b.valid)).toEqual([true, false, true])
  })

  it("detects a changed bidder", () => {
    const { lot, bids } = threeBids(version)
    bids[0] = { ...bids[0], bidderId: BRUNO }
    expect(chain.verify(lot, bids).firstInvalidSeq).toBe(1)
  })

  it("detects a changed time", () => {
    const { lot, bids } = threeBids(version)
    bids[2] = { ...bids[2], createdAt: at(31) }
    expect(chain.verify(lot, bids).firstInvalidSeq).toBe(3)
  })

  it("detects an edited mac", () => {
    const { lot, bids } = threeBids(version)
    bids[1] = { ...bids[1], mac: "0".repeat(64) }
    const result = chain.verify(lot, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(2)
  })

  it("detects a bid removed from the middle", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify(lot, [bids[0], bids[2]])
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(3)
    expect(result.issues).toContain("COUNT_MISMATCH")
  })

  it("detects a bid removed from the end as 'truncated'", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify(lot, bids.slice(0, 2))
    expect(result.verdict).toBe("truncated")
    expect(result.firstInvalidSeq).toBeNull()
    expect(result.issues).toContain("HEAD_MISMATCH")
  })

  it("detects the last bid removed and the lot state rewritten", () => {
    const { lot, bids } = threeBids(version)
    const forged = {
      ...lot,
      bidCount: 2,
      currentBidCents: 10_500,
      leaderId: BRUNO,
    }
    expect(chain.verify(forged, bids.slice(0, 2)).verdict).toBe("tampered")
  })

  it("detects a fake bid inserted at the end", () => {
    const { lot, bids } = threeBids(version)
    const fake: ChainBid = {
      seq: 4,
      bidderId: BRUNO,
      amountCents: 12_000,
      createdAt: at(40),
      mac: "f".repeat(64),
    }
    const forged = {
      ...lot,
      bidCount: 4,
      currentBidCents: 12_000,
      leaderId: BRUNO,
    }
    const result = chain.verify(forged, [...bids, fake])
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(4)
  })

  it("detects a fake bid inserted without updating the lot", () => {
    const { lot, bids } = threeBids(version)
    const fake: ChainBid = {
      seq: 4,
      bidderId: BRUNO,
      amountCents: 12_000,
      createdAt: at(40),
      mac: "f".repeat(64),
    }
    expect(chain.verify(lot, [...bids, fake]).verdict).toBe("tampered")
  })

  it("detects seq swapped between two bids", () => {
    const { lot, bids } = threeBids(version)
    const swapped = [{ ...bids[0], seq: 2 }, { ...bids[1], seq: 1 }, bids[2]]
    const result = chain.verify(lot, swapped)
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(1)
  })

  it("detects current_bid_cents changed on the lot", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify({ ...lot, currentBidCents: 99_000 }, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toEqual(["LOT_STATE_MISMATCH"])
  })

  it("detects leader_id changed on the lot", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify({ ...lot, leaderId: BRUNO }, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toEqual(["LOT_STATE_MISMATCH"])
  })

  it("detects the starting bid changed after bids exist", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify({ ...lot, startingBidCents: 1 }, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(1)
  })

  it("detects a changed increment", () => {
    const { lot, bids } = threeBids(version)
    const result = chain.verify({ ...lot, minIncrementCents: 1 }, bids)
    expect(result.firstInvalidSeq).toBe(1)
  })

  it("detects a changed start, even with no bids", () => {
    const { lot, bids } = buildLot([], version)
    const result = chain.verify(
      { ...lot, startsAt: new Date("2026-10-23T11:00:00.000Z") },
      bids,
    )
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toContain("HEAD_MISMATCH")
  })

  it("does not verify with another key", () => {
    const { lot, bids } = threeBids(version)
    const other = createChain("b".repeat(64))
    expect(other.verify(lot, bids).verdict).toBe("tampered")
  })
})

describe("chain.pseudonym", () => {
  it("is stable, short and hexadecimal", () => {
    const first = chain.pseudonym(LOT_ID, ANA)
    expect(first).toMatch(/^[0-9a-f]{6}$/)
    expect(chain.pseudonym(LOT_ID, ANA)).toBe(first)
  })

  it("changes per bidder and per lot", () => {
    const other = "22222222-2222-4222-8222-222222222222"
    expect(chain.pseudonym(LOT_ID, ANA)).not.toBe(
      chain.pseudonym(LOT_ID, BRUNO),
    )
    expect(chain.pseudonym(LOT_ID, ANA)).not.toBe(chain.pseudonym(other, ANA))
  })
})

describe("chain.fingerprint", () => {
  it("uses the first 16 characters of head_mac", () => {
    const { lot } = threeBids()
    expect(chain.fingerprint(lot.headMac)).toBe(lot.headMac.slice(0, 16))
  })
})

describe("chain.verifyReceipt", () => {
  const receiptFor = (lot: LotState, last: ChainBid) => ({
    winnerId: last.bidderId,
    amountCents: last.amountCents,
    chainMac: lot.headMac,
  })

  it("accepts a receipt that matches the last bid", () => {
    const { lot, bids } = threeBids()
    expect(chain.verifyReceipt(lot, bids, receiptFor(lot, bids[2]))).toBe(true)
  })

  it("rejects a different amount, winner or chain_mac", () => {
    const { lot, bids } = threeBids()
    const receipt = receiptFor(lot, bids[2])
    expect(chain.verifyReceipt(lot, bids, { ...receipt, amountCents: 1 })).toBe(
      false,
    )
    expect(
      chain.verifyReceipt(lot, bids, { ...receipt, winnerId: BRUNO }),
    ).toBe(false)
    expect(
      chain.verifyReceipt(lot, bids, { ...receipt, chainMac: "0".repeat(64) }),
    ).toBe(false)
  })

  it("rejects when the chain was tampered with", () => {
    const { lot, bids } = threeBids()
    const receipt = receiptFor(lot, bids[2])
    const tampered = [bids[0], { ...bids[1], amountCents: 1 }, bids[2]]
    expect(chain.verifyReceipt(lot, tampered, receipt)).toBe(false)
  })

  it("rejects when the last bid was removed", () => {
    const { lot, bids } = threeBids()
    expect(
      chain.verifyReceipt(lot, bids.slice(0, 2), receiptFor(lot, bids[2])),
    ).toBe(false)
  })

  it("rejects a receipt for a lot with no bids", () => {
    const { lot } = buildLot([])
    const receipt = {
      winnerId: ANA,
      amountCents: 10_000,
      chainMac: lot.headMac,
    }
    expect(chain.verifyReceipt(lot, [], receipt)).toBe(false)
  })
})

describe("chain v2: end time, cancellation and settlement inside the chain", () => {
  const hours = (n: number) => new Date(ENDS_AT.getTime() + n * 3_600_000)

  // With the head recomputed the way the application does on cancel or settle
  const withHead = (
    lot: LotState,
    bids: ChainBid[],
    change: Partial<Pick<LotState, "cancelledAt" | "settledAt">>,
  ) => {
    const next = { ...lot, ...change }
    return {
      ...next,
      headMac: chain.headMac(
        next,
        bids.length,
        bids.at(-1)?.mac ?? chain.genesis(lot),
      ),
    }
  }

  it("detects changed ends_at", () => {
    const { lot, bids } = threeBids()
    const result = chain.verify({ ...lot, endsAt: hours(5) }, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toContain("HEAD_MISMATCH")
    expect(result.issues).toContain("ENDS_AT_MISMATCH")
  })

  it("detects changed ends_at on a lot with no bids", () => {
    const { lot, bids } = buildLot([])
    const result = chain.verify({ ...lot, endsAt: hours(-1) }, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toContain("HEAD_MISMATCH")
  })

  it("detects changed original_ends_at, with and without bids", () => {
    const withBids = threeBids()
    const a = chain.verify(
      { ...withBids.lot, originalEndsAt: hours(2) },
      withBids.bids,
    )
    expect(a.verdict).toBe("tampered")
    expect(a.firstInvalidSeq).toBe(1)

    const empty = buildLot([])
    const b = chain.verify({ ...empty.lot, originalEndsAt: hours(2) }, [])
    expect(b.verdict).toBe("tampered")
  })

  it("detects cleared cancelled_at", () => {
    const { lot, bids } = threeBids()
    const cancelled = withHead(lot, bids, { cancelledAt: at(50) })
    expect(chain.verify(cancelled, bids).verdict).toBe("intact")

    const erased = { ...cancelled, cancelledAt: null }
    const result = chain.verify(erased, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toEqual(["HEAD_MISMATCH"])
  })

  it("detects cancelled_at filled in without going through the application", () => {
    const { lot, bids } = threeBids()
    const result = chain.verify({ ...lot, cancelledAt: at(50) }, bids)
    expect(result.verdict).toBe("tampered")
    expect(result.issues).toEqual(["HEAD_MISMATCH"])
  })

  it("detects settled_at filled in, cleared or changed", () => {
    const { lot, bids } = threeBids()
    expect(chain.verify({ ...lot, settledAt: at(50) }, bids).issues).toEqual([
      "HEAD_MISMATCH",
    ])

    const settled = withHead(lot, bids, { settledAt: at(50) })
    expect(chain.verify(settled, bids).verdict).toBe("intact")
    expect(chain.verify({ ...settled, settledAt: null }, bids).verdict).toBe(
      "tampered",
    )
    expect(chain.verify({ ...settled, settledAt: at(51) }, bids).verdict).toBe(
      "tampered",
    )
  })

  it("a cancelled or settled lot with no bids is also covered", () => {
    const { lot, bids } = buildLot([])
    const cancelled = withHead(lot, bids, { cancelledAt: at(5) })
    expect(chain.verify(cancelled, bids).verdict).toBe("intact")
    expect(
      chain.verify({ ...cancelled, cancelledAt: null }, bids).verdict,
    ).toBe("tampered")
  })

  it("the extension is a signed fact on each bid", () => {
    const { lot, bids } = buildLot([
      { bidderId: ANA, amountCents: 10_000, createdAt: at(10) },
      {
        bidderId: BRUNO,
        amountCents: 10_500,
        createdAt: at(20),
        endsAtAfter: hours(0.5),
      },
    ])
    expect(lot.endsAt).toEqual(hours(0.5))
    expect(chain.verify(lot, bids).verdict).toBe("intact")

    // changing the end time stored on a bid invalidates that bid
    const forgedBid = [bids[0], { ...bids[1], endsAtAfter: hours(9) }]
    expect(chain.verify(lot, forgedBid).firstInvalidSeq).toBe(2)

    // rolling the lot's end time back to the original hides the extension, and is detected
    const rolledBack = chain.verify({ ...lot, endsAt: ENDS_AT }, bids)
    expect(rolledBack.verdict).toBe("tampered")
    expect(rolledBack.issues).toContain("ENDS_AT_MISMATCH")
  })

  it("a v2 bid without a stored end time is invalid", () => {
    const { lot, bids } = threeBids()
    const stripped = [bids[0], { ...bids[1], endsAtAfter: null }, bids[2]]
    const result = chain.verify(lot, stripped)
    expect(result.verdict).toBe("tampered")
    expect(result.firstInvalidSeq).toBe(2)
  })

  it("the receipt keeps the head with the settlement and stays valid", () => {
    const { lot, bids } = threeBids()
    const settled = withHead(lot, bids, { settledAt: at(50) })
    const receipt = {
      winnerId: ANA,
      amountCents: 11_000,
      chainMac: settled.headMac,
    }
    expect(chain.verifyReceipt(settled, bids, receipt)).toBe(true)
    // the head from before settlement is no longer valid
    expect(
      chain.verifyReceipt(settled, bids, { ...receipt, chainMac: lot.headMac }),
    ).toBe(false)
  })
})

describe("chain v1: compatibility with old lots", () => {
  // The original formula, written separately so the test does not depend on the new code
  const legacy = (parts: (string | number)[]) =>
    createHmac("sha256", SECRET).update(JSON.stringify(parts)).digest("hex")

  it("v1 computes exactly the old formulas", () => {
    const rules = rulesFor(1)
    const genesis = legacy([
      "genesis",
      LOT_ID,
      "10000",
      "500",
      rules.startsAt.toISOString(),
    ])
    expect(chain.genesis(rules)).toBe(genesis)

    const bid = {
      seq: 1,
      bidderId: ANA,
      amountCents: 10_000,
      createdAt: at(10),
    }
    const bidMac = legacy([
      "bid",
      LOT_ID,
      1,
      ANA,
      "10000",
      at(10).toISOString(),
      genesis,
    ])
    expect(chain.bidMac(rules, bid, genesis)).toBe(bidMac)

    const head = legacy(["head", LOT_ID, 1, bidMac])
    const lotHead = {
      id: LOT_ID,
      chainVersion: 1,
      endsAt: ENDS_AT,
      cancelledAt: null,
      settledAt: null,
    }
    expect(chain.headMac(lotHead, 1, bidMac)).toBe(head)
  })

  it("v2 produces different values from v1 for the same lot", () => {
    expect(chain.genesis(rulesFor(2))).not.toBe(chain.genesis(rulesFor(1)))
  })

  it("on v1 the lot's end time stays outside the chain (known limit)", () => {
    const { lot, bids } = threeBids(1)
    const result = chain.verify({ ...lot, endsAt: new Date(0) }, bids)
    expect(result.verdict).toBe("intact")
  })
})
