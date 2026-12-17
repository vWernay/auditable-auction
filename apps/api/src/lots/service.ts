import { randomUUID } from "node:crypto"
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm"
import { CURRENT_CHAIN_VERSION } from "../audit/chain.js"
import { chain } from "../audit/index.js"
import { lastMac } from "../audit/last-mac.js"
import { minimumBidCents } from "../bids/rules.js"
import { scryfall } from "../cards/scryfall.js"
import { db } from "../db/client.js"
import { bids, lots, receipts } from "../db/schema.js"
import { AppError } from "../errors.js"
import { lotEvents } from "../events/bus.js"
import type { LotSummary } from "./schemas.js"
import { type LotStatus, lotStatus } from "./status.js"

type Lot = typeof lots.$inferSelect

// Lets the auctioneer pick "start now" without running into the clock
const START_TOLERANCE_MS = 60_000

export function toSummary(lot: Lot, now: Date): LotSummary {
  return {
    id: lot.id,
    title: lot.title,
    imageUrl: lot.imageUrl,
    attributes: lot.attributes,
    status: lotStatus(lot, now),
    startingBidCents: lot.startingBidCents,
    minIncrementCents: lot.minIncrementCents,
    currentBidCents: lot.currentBidCents,
    minNextBidCents: minimumBidCents(lot),
    bidCount: lot.bidCount,
    startsAt: lot.startsAt.toISOString(),
    endsAt: lot.endsAt.toISOString(),
    originalEndsAt: lot.originalEndsAt.toISOString(),
  }
}

type CreateLotInput = {
  auctioneerId: string
  scryfallId: string
  startingBidCents: number
  minIncrementCents: number
  startsAt: Date
  endsAt: Date
}

export async function createLot(input: CreateLotInput, now = new Date()) {
  const { startsAt, endsAt } = input
  if (endsAt <= startsAt) {
    throw new AppError(
      422,
      "INVALID_SCHEDULE",
      "The auction end must be after its start.",
    )
  }
  if (startsAt.getTime() < now.getTime() - START_TOLERANCE_MS) {
    throw new AppError(
      422,
      "INVALID_SCHEDULE",
      "The auction start cannot be in the past.",
    )
  }

  // The card is copied into the database, so the lot no longer depends on Scryfall
  const card = await scryfall.getCard(input.scryfallId)

  const id = randomUUID()
  const [lot] = await db
    .insert(lots)
    .values({
      id,
      auctioneerId: input.auctioneerId,
      scryfallId: card.scryfallId,
      title: card.name,
      imageUrl: card.imageUrl,
      attributes: {
        set: card.set,
        rarity: card.rarity,
        artist: card.artist ?? undefined,
        typeLine: card.typeLine,
        releasedAt: card.releasedAt,
        refPriceUsd: card.refPriceUsd,
        refPriceEur: card.refPriceEur,
      },
      startingBidCents: input.startingBidCents,
      minIncrementCents: input.minIncrementCents,
      startsAt,
      endsAt,
      originalEndsAt: endsAt,
      chainVersion: CURRENT_CHAIN_VERSION,
      headMac: chain.initialHeadMac({
        id,
        startingBidCents: input.startingBidCents,
        minIncrementCents: input.minIncrementCents,
        startsAt,
        originalEndsAt: endsAt,
        chainVersion: CURRENT_CHAIN_VERSION,
      }),
    })
    .returning()
  return toSummary(lot, now)
}

type ListFilter = {
  status?: Exclude<LotStatus, "cancelled">
  q?: string
  limit: number
  offset: number
}

function statusCondition(status: ListFilter["status"], now: Date) {
  if (status === "live")
    return and(lte(lots.startsAt, now), gt(lots.endsAt, now))
  if (status === "scheduled") return gt(lots.startsAt, now)
  if (status === "ended") return lte(lots.endsAt, now)
  return undefined
}

function searchCondition(q: string | undefined) {
  if (!q) return undefined
  const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  return or(
    ilike(lots.title, pattern),
    sql`${lots.attributes}->>'set' ilike ${pattern}`,
  )
}

// The catalog never shows cancelled lots
export async function listLots(filter: ListFilter, now = new Date()) {
  const where = and(
    isNull(lots.cancelledAt),
    statusCondition(filter.status, now),
    searchCondition(filter.q),
  )
  const order =
    filter.status === "ended"
      ? desc(lots.endsAt)
      : filter.status
        ? asc(filter.status === "live" ? lots.endsAt : lots.startsAt)
        : desc(lots.createdAt)

  const [rows, total] = await Promise.all([
    db
      .select()
      .from(lots)
      .where(where)
      .orderBy(order, asc(lots.id))
      .limit(filter.limit)
      .offset(filter.offset),
    db.$count(lots, where),
  ])
  return { items: rows.map((lot) => toSummary(lot, now)), total }
}

export async function getLotDetail(
  lotId: string,
  viewerId: string | null,
  now = new Date(),
) {
  const [lot] = await db.select().from(lots).where(eq(lots.id, lotId))
  if (!lot) throw new AppError(404, "NOT_FOUND", "Lot not found.")

  const rows = await db
    .select()
    .from(bids)
    .where(eq(bids.lotId, lotId))
    .orderBy(asc(bids.seq))
  const [receipt] = await db
    .select()
    .from(receipts)
    .where(eq(receipts.lotId, lotId))

  const summary = toSummary(lot, now)
  const outcome =
    summary.status !== "ended"
      ? null
      : receipt
        ? "sold"
        : lot.bidCount === 0
          ? "unsold"
          : "settling"

  return {
    ...summary,
    bids: rows.map((bid) => ({
      seq: bid.seq,
      pseudonym: chain.pseudonym(lotId, bid.bidderId),
      amountCents: bid.amountCents,
      createdAt: bid.createdAt.toISOString(),
    })),
    serverNow: now.toISOString(),
    myPseudonym: viewerId ? chain.pseudonym(lotId, viewerId) : null,
    result: {
      outcome,
      finalAmountCents: receipt?.amountCents ?? null,
      receiptId: receipt?.id ?? null,
      winnerPseudonym: receipt
        ? chain.pseudonym(lotId, receipt.winnerId)
        : null,
    },
  } as const
}

// With bids, it only cancels if the auctioneer confirms.
// The refund is automatic. The balance is only debited at settlement, so the committed amount disappears with it.
export async function cancelLot(
  lotId: string,
  auctioneerId: string,
  { confirmBids = false }: { confirmBids?: boolean } = {},
  now = new Date(),
) {
  let cancelledNow = false
  const summary = await db.transaction(async (tx) => {
    // Same lock as a bid: cancellation and bids never interleave
    const [lot] = await tx
      .select()
      .from(lots)
      .where(eq(lots.id, lotId))
      .for("update")
    if (!lot) throw new AppError(404, "NOT_FOUND", "Lot not found.")
    if (lot.auctioneerId !== auctioneerId) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "This lot belongs to another auctioneer.",
      )
    }
    if (lot.cancelledAt) return toSummary(lot, now)
    if (lot.settledAt) {
      throw new AppError(
        409,
        "LOT_ALREADY_SETTLED",
        "This lot has already been settled.",
      )
    }
    if (lot.bidCount > 0 && !confirmBids) {
      throw new AppError(
        409,
        "LOT_HAS_BIDS",
        `This lot already has ${lot.bidCount} ${lot.bidCount === 1 ? "bid" : "bids"}. Confirm the cancellation to refund the committed amount.`,
      )
    }

    // The cancellation goes into the chain: clearing cancelled_at later would be detected
    const headMac = chain.headMac(
      { ...lot, cancelledAt: now },
      lot.bidCount,
      await lastMac(tx, lot),
    )
    const [updated] = await tx
      .update(lots)
      .set({ cancelledAt: now, headMac })
      .where(eq(lots.id, lotId))
      .returning()
    cancelledNow = true
    return toSummary(updated, now)
  })

  if (cancelledNow) lotEvents.publish(lotId, { type: "cancelled", data: {} })
  return summary
}

export async function listAuctioneerLots(
  auctioneerId: string,
  { limit, offset }: { limit: number; offset: number },
  now = new Date(),
) {
  const rows = await db
    .select({ lot: lots, receipt: receipts })
    .from(lots)
    .leftJoin(receipts, eq(receipts.lotId, lots.id))
    .where(eq(lots.auctioneerId, auctioneerId))
    .orderBy(desc(lots.createdAt), asc(lots.id))
    .limit(limit)
    .offset(offset)

  // Totals cover all of the auctioneer's lots, not just the page
  const [totals] = await db
    .select({
      total: sql<string>`count(*)`,
      open: sql<string>`count(*) filter (where ${lots.cancelledAt} is null and ${lots.endsAt} > ${now})`,
      sold: sql<string>`count(${receipts.id})`,
      received: sql<string>`coalesce(sum(${receipts.amountCents}), 0)`,
    })
    .from(lots)
    .leftJoin(receipts, eq(receipts.lotId, lots.id))
    .where(eq(lots.auctioneerId, auctioneerId))

  return {
    lots: rows.map(({ lot, receipt }) => {
      const summary = toSummary(lot, now)
      const ended = summary.status === "ended"
      const outcome = !ended
        ? null
        : receipt
          ? "sold"
          : lot.bidCount === 0
            ? "unsold"
            : "settling"
      return {
        ...summary,
        result: {
          outcome,
          finalAmountCents: receipt?.amountCents ?? null,
          receiptId: receipt?.id ?? null,
        } as const,
      }
    }),
    total: Number(totals.total),
    counts: { open: Number(totals.open), sold: Number(totals.sold) },
    totalReceivedCents: Number(totals.received),
  }
}
