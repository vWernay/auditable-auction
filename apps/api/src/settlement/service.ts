import { and, asc, eq, isNull, lte, sql } from "drizzle-orm"
import { chain } from "../audit/index.js"
import { lastMac } from "../audit/last-mac.js"
import { db } from "../db/client.js"
import { bids, lots, receipts, users } from "../db/schema.js"
import { lotEvents } from "../events/bus.js"
import { recordEntry } from "../wallet/ledger.js"

export type SettleResult =
  | {
      outcome: "sold"
      lotId: string
      receiptId: string
      winnerId: string
      amountCents: number
    }
  | { outcome: "unsold"; lotId: string }
  | { outcome: "tampered"; lotId: string }
  | { outcome: "skipped"; lotId: string }
  | { outcome: "failed"; lotId: string; error: unknown }

type Clock = () => Date

export async function settleLot(
  lotId: string,
  clock: Clock = () => new Date(),
): Promise<SettleResult> {
  const result = await db.transaction(async (tx): Promise<SettleResult> => {
    // SKIP LOCKED: if a bid or another worker holds the lot, try again next time
    const [lot] = await tx
      .select()
      .from(lots)
      .where(eq(lots.id, lotId))
      .for("update", { skipLocked: true })
    if (!lot) return { outcome: "skipped", lotId }

    // Checking again, since a last-minute bid may have extended the lot
    const now = clock()
    if (lot.settledAt || lot.cancelledAt || now < lot.endsAt) {
      return { outcome: "skipped", lotId }
    }

    // Settlement goes into the chain, so head_mac is recomputed with settled_at
    const settledHead = async () =>
      chain.headMac(
        { ...lot, settledAt: now },
        lot.bidCount,
        await lastMac(tx, lot),
      )

    if (lot.bidCount === 0) {
      await tx
        .update(lots)
        .set({ settledAt: now, headMac: await settledHead() })
        .where(eq(lots.id, lotId))
      return { outcome: "unsold", lotId }
    }

    const rows = await tx
      .select()
      .from(bids)
      .where(eq(bids.lotId, lotId))
      .orderBy(asc(bids.seq))
    const audit = chain.verify(lot, rows)
    if (audit.verdict !== "intact" || !lot.leaderId || !lot.currentBidCents) {
      return { outcome: "tampered", lotId }
    }
    const winnerId = lot.leaderId
    const amountCents = lot.currentBidCents

    // Lock order: lot, then users by id
    for (const userId of [winnerId, lot.auctioneerId].sort()) {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for("update")
    }
    const [winner] = await tx
      .update(users)
      .set({ balanceCents: sql`${users.balanceCents} - ${amountCents}` })
      .where(eq(users.id, winnerId))
      .returning({ balanceCents: users.balanceCents })
    await recordEntry(tx, {
      userId: winnerId,
      kind: "lot_debit",
      amountCents: -amountCents,
      balanceAfterCents: winner.balanceCents,
      lotId,
    })
    const [auctioneer] = await tx
      .update(users)
      .set({ balanceCents: sql`${users.balanceCents} + ${amountCents}` })
      .where(eq(users.id, lot.auctioneerId))
      .returning({ balanceCents: users.balanceCents })
    await recordEntry(tx, {
      userId: lot.auctioneerId,
      kind: "lot_credit",
      amountCents,
      balanceAfterCents: auctioneer.balanceCents,
      lotId,
    })

    // UNIQUE (lot_id) on receipts prevents settling the same lot twice
    const headMac = await settledHead()
    const [receipt] = await tx
      .insert(receipts)
      .values({
        lotId,
        winnerId,
        amountCents,
        chainMac: headMac,
        issuedAt: now,
      })
      .returning({ id: receipts.id })
    await tx
      .update(lots)
      .set({ settledAt: now, headMac })
      .where(eq(lots.id, lotId))

    return {
      outcome: "sold",
      lotId,
      receiptId: receipt.id,
      winnerId,
      amountCents,
    }
  })

  // Only after the commit; a tampered or skipped lot emits no event
  if (result.outcome === "sold") {
    lotEvents.publish(lotId, {
      type: "settled",
      data: {
        receiptId: result.receiptId,
        winnerPseudonym: chain.pseudonym(lotId, result.winnerId),
      },
    })
  } else if (result.outcome === "unsold") {
    lotEvents.publish(lotId, {
      type: "settled",
      data: { receiptId: null, winnerPseudonym: null },
    })
  }
  return result
}

// A problem lot does not block the others
export async function settleDueLots(clock: Clock = () => new Date()) {
  const due = await db
    .select({ id: lots.id })
    .from(lots)
    .where(
      and(
        lte(lots.endsAt, clock()),
        isNull(lots.settledAt),
        isNull(lots.cancelledAt),
      ),
    )
    .orderBy(asc(lots.endsAt))

  const results: SettleResult[] = []
  for (const { id } of due) {
    try {
      results.push(await settleLot(id, clock))
    } catch (error) {
      results.push({ outcome: "failed", lotId: id, error })
    }
  }
  return results
}
