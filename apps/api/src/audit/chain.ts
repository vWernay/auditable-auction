import { createHmac, timingSafeEqual } from "node:crypto"

// v1: the lot's end time, cancellation and settlement are outside the chain.
// v2: the chain also covers those three. Old lots stay on v1.
export const CURRENT_CHAIN_VERSION = 2

export type LotRules = {
  id: string
  startingBidCents: number
  minIncrementCents: number
  startsAt: Date
  originalEndsAt: Date
  chainVersion: number
}

// What the head of the chain binds besides the bids (v2 only)
export type LotHead = {
  id: string
  chainVersion: number
  endsAt: Date
  cancelledAt: Date | null
  settledAt: Date | null
}

export type LotState = LotRules &
  LotHead & {
    bidCount: number
    headMac: string
    currentBidCents: number | null
    leaderId: string | null
  }

export type BidData = {
  seq: number
  bidderId: string
  amountCents: number
  createdAt: Date
  // the lot's end time after this bid; v2 only
  endsAtAfter?: Date | null
}

export type ChainBid = BidData & { mac: string }

export type ReceiptData = {
  winnerId: string
  amountCents: number
  chainMac: string
}

export type AuditIssue =
  | "COUNT_MISMATCH"
  | "HEAD_MISMATCH"
  | "LOT_STATE_MISMATCH"
  | "ENDS_AT_MISMATCH"

export type AuditResult = {
  verdict: "intact" | "tampered" | "truncated"
  firstInvalidSeq: number | null
  bids: { seq: number; valid: boolean }[]
  issues: AuditIssue[]
}

const PSEUDONYM_LENGTH = 6
const FINGERPRINT_LENGTH = 16

function sameMac(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * HMAC-SHA256 chain of a lot's bids.
 *
 * The whole HMAC input is an array serialized with JSON.stringify: the order
 * is fixed and each field is delimited, so different values do not collide.
 * Money -> string and dates -> ISO UTC.
 */
export function createChain(secret: string) {
  const mac = (parts: (string | number | null)[]) =>
    createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex")

  /** Initial link: binds the lot rules and is not stored in the database. */
  function genesis(lot: LotRules) {
    const rules = [
      "genesis",
      lot.id,
      String(lot.startingBidCents),
      String(lot.minIncrementCents),
      lot.startsAt.toISOString(),
    ]
    if (lot.chainVersion < 2) return mac(rules)
    return mac([...rules, lot.originalEndsAt.toISOString()])
  }

  function bidMac(
    lot: { id: string; chainVersion: number },
    bid: BidData,
    previousMac: string,
  ) {
    const fields = [
      "bid",
      lot.id,
      bid.seq,
      bid.bidderId,
      String(bid.amountCents),
      bid.createdAt.toISOString(),
    ]
    if (lot.chainVersion < 2) return mac([...fields, previousMac])
    // without a stored end time the value is empty and never matches a valid MAC
    const endsAtAfter = bid.endsAtAfter?.toISOString() ?? ""
    return mac([...fields, endsAtAfter, previousMac])
  }

  /** Head of the chain: binds the bid count to the last link and, on v2, the lot state. */
  function headMac(lot: LotHead, bidCount: number, lastMac: string) {
    const fields = ["head", lot.id, bidCount, lastMac]
    if (lot.chainVersion < 2) return mac(fields)
    return mac([
      ...fields,
      lot.endsAt.toISOString(),
      lot.cancelledAt?.toISOString() ?? null,
      lot.settledAt?.toISOString() ?? null,
    ])
  }

  /** `head_mac` of a newly created lot, which has no bids yet. */
  function initialHeadMac(lot: LotRules) {
    return headMac(
      {
        id: lot.id,
        chainVersion: lot.chainVersion,
        endsAt: lot.originalEndsAt,
        cancelledAt: null,
        settledAt: null,
      },
      0,
      genesis(lot),
    )
  }

  /** Bidder pseudonym, different for each lot. */
  function pseudonym(lotId: string, userId: string) {
    return mac(["pseudonym", lotId, userId]).slice(0, PSEUDONYM_LENGTH)
  }

  /** Public fingerprint of the chain, repeated on the receipt. */
  function fingerprint(head: string) {
    return head.slice(0, FINGERPRINT_LENGTH)
  }

  function verify(lot: LotState, storedBids: ChainBid[]): AuditResult {
    const bids = [...storedBids].sort((a, b) => a.seq - b.seq)
    const issues: AuditIssue[] = []

    let previousMac = genesis(lot)
    const checked = bids.map((bid, index) => {
      const valid =
        bid.seq === index + 1 &&
        (lot.chainVersion < 2 || bid.endsAtAfter != null) &&
        sameMac(bid.mac, bidMac(lot, bid, previousMac))
      // Continues from the stored MAC, so a tampered bid does not invalidate the later ones.
      previousMac = bid.mac
      return { seq: bid.seq, valid }
    })
    const firstInvalid = checked.find((bid) => !bid.valid)

    if (bids.length !== lot.bidCount) issues.push("COUNT_MISMATCH")
    if (!sameMac(lot.headMac, headMac(lot, lot.bidCount, previousMac))) {
      issues.push("HEAD_MISMATCH")
    }
    const last = bids.at(-1)
    if (lot.chainVersion >= 2) {
      const expectedEnd = last?.endsAtAfter ?? lot.originalEndsAt
      if (lot.endsAt.getTime() !== expectedEnd.getTime()) {
        issues.push("ENDS_AT_MISMATCH")
      }
    }
    if (
      lot.currentBidCents !== (last?.amountCents ?? null) ||
      lot.leaderId !== (last?.bidderId ?? null)
    ) {
      issues.push("LOT_STATE_MISMATCH")
    }

    let verdict: AuditResult["verdict"] = "intact"
    if (firstInvalid) verdict = "tampered"
    else if (bids.length < lot.bidCount) verdict = "truncated"
    else if (issues.length > 0) verdict = "tampered"

    return {
      verdict,
      firstInvalidSeq: firstInvalid?.seq ?? null,
      bids: checked,
      issues,
    }
  }

  // The receipt is valid if the chain is intact and it matches the last bid.
  function verifyReceipt(
    lot: LotState,
    storedBids: ChainBid[],
    receipt: ReceiptData,
  ) {
    if (verify(lot, storedBids).verdict !== "intact") return false
    const last = [...storedBids].sort((a, b) => a.seq - b.seq).at(-1)
    return (
      last !== undefined &&
      receipt.winnerId === last.bidderId &&
      receipt.amountCents === last.amountCents &&
      sameMac(receipt.chainMac, lot.headMac)
    )
  }

  return {
    genesis,
    bidMac,
    headMac,
    initialHeadMac,
    pseudonym,
    fingerprint,
    verify,
    verifyReceipt,
  }
}

export type Chain = ReturnType<typeof createChain>
