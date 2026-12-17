import type { lots } from "../db/schema.js"
import { AppError } from "../errors.js"
import { formatCents } from "../money.js"

type Lot = typeof lots.$inferSelect

export const EXTENSION_MS = 2 * 60 * 1000

export function minimumBidCents(
  lot: Pick<
    Lot,
    "bidCount" | "startingBidCents" | "currentBidCents" | "minIncrementCents"
  >,
) {
  if (lot.bidCount === 0 || lot.currentBidCents === null) {
    return lot.startingBidCents
  }
  return lot.currentBidCents + lot.minIncrementCents
}

export function assertBiddable(lot: Lot, bidderId: string, now: Date) {
  if (lot.cancelledAt) {
    throw new AppError(409, "LOT_CANCELLED", "This lot was cancelled.")
  }
  if (now < lot.startsAt) {
    throw new AppError(
      409,
      "LOT_NOT_STARTED",
      "This lot has not started yet.",
      {
        startsAt: lot.startsAt.toISOString(),
      },
    )
  }
  if (now >= lot.endsAt || lot.settledAt) {
    throw new AppError(409, "LOT_ENDED", "This lot has already ended.")
  }
  if (lot.leaderId === bidderId) {
    throw new AppError(
      409,
      "ALREADY_WINNING",
      "You are already winning this lot.",
    )
  }
}

export function assertAboveMinimum(lot: Lot, amountCents: number) {
  const minimumCents = minimumBidCents(lot)
  if (amountCents < minimumCents) {
    throw new AppError(
      422,
      "BID_BELOW_MINIMUM",
      `The minimum bid is now ${formatCents(minimumCents)}.`,
      { minimumCents },
    )
  }
}

export function assertFunds(
  amountCents: number,
  balanceCents: number,
  committed: number,
) {
  const availableCents = balanceCents - committed
  if (amountCents > availableCents) {
    throw new AppError(
      422,
      "INSUFFICIENT_FUNDS",
      `Insufficient balance. Available: ${formatCents(availableCents)}.`,
      { availableCents },
    )
  }
}

// A bid in the last 2 minutes always leaves 2 minutes on the clock.
export function extendedEndsAt(endsAt: Date, now: Date) {
  const target = new Date(now.getTime() + EXTENSION_MS)
  return target > endsAt ? target : endsAt
}
