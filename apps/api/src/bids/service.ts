import { eq } from "drizzle-orm"
import { chain } from "../audit/index.js"
import { lastMac } from "../audit/last-mac.js"
import { db } from "../db/client.js"
import { bids, lots, users } from "../db/schema.js"
import { AppError } from "../errors.js"
import { lotEvents } from "../events/bus.js"
import { committedCents } from "../wallet/balance.js"
import {
  assertAboveMinimum,
  assertBiddable,
  assertFunds,
  extendedEndsAt,
  minimumBidCents,
} from "./rules.js"

type PlaceBidInput = { lotId: string; bidderId: string; amountCents: number }

// The clock is injectable so tests can control the time.
export async function placeBid(
  input: PlaceBidInput,
  clock: () => Date = () => new Date(),
) {
  const { lotId, bidderId, amountCents } = input

  const placed = await db.transaction(async (tx) => {
    // Lock order: lot first, then the bidder.
    const [lot] = await tx
      .select()
      .from(lots)
      .where(eq(lots.id, lotId))
      .for("update")
    if (!lot) throw new AppError(404, "NOT_FOUND", "Lot not found.")

    // The time is read after the lock, so the bid uses the moment it was accepted.
    const now = clock()
    assertBiddable(lot, bidderId, now)
    assertAboveMinimum(lot, amountCents)

    const [bidder] = await tx
      .select({ balanceCents: users.balanceCents })
      .from(users)
      .where(eq(users.id, bidderId))
      .for("update")
    if (!bidder) throw new AppError(401, "UNAUTHENTICATED", "User not found.")

    // Computed after the user lock, to see concurrent bids.
    assertFunds(
      amountCents,
      bidder.balanceCents,
      await committedCents(tx, bidderId),
    )

    const endsAt = extendedEndsAt(lot.endsAt, now)
    const data = {
      seq: lot.bidCount + 1,
      bidderId,
      amountCents,
      createdAt: now,
      // on v2 each bid records the end time it produced (the extension becomes a signed fact)
      endsAtAfter: lot.chainVersion >= 2 ? endsAt : null,
    }
    const mac = chain.bidMac(lot, data, await lastMac(tx, lot))
    await tx.insert(bids).values({ lotId, ...data, mac })

    const updated = {
      currentBidCents: amountCents,
      leaderId: bidderId,
      bidCount: data.seq,
      headMac: chain.headMac({ ...lot, endsAt }, data.seq, mac),
      endsAt,
    }
    await tx.update(lots).set(updated).where(eq(lots.id, lotId))

    return {
      bid: {
        seq: data.seq,
        pseudonym: chain.pseudonym(lotId, bidderId),
        amountCents,
        createdAt: now,
      },
      lot: {
        currentBidCents: amountCents,
        bidCount: data.seq,
        minNextBidCents: minimumBidCents({ ...lot, ...updated }),
        endsAt,
        extended: endsAt > lot.endsAt,
      },
    }
  })

  // Only after the commit, so nobody receives a bid that ended up rolled back
  lotEvents.publish(lotId, {
    type: "bid",
    data: {
      seq: placed.bid.seq,
      pseudonym: placed.bid.pseudonym,
      amountCents: placed.bid.amountCents,
      createdAt: placed.bid.createdAt.toISOString(),
      minNextBidCents: placed.lot.minNextBidCents,
      endsAt: placed.lot.endsAt.toISOString(),
    },
  })
  return placed
}
