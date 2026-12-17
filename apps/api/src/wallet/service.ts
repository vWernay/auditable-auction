import { eq, sql } from "drizzle-orm"
import { db } from "../db/client.js"
import { users } from "../db/schema.js"
import { AppError } from "../errors.js"
import { committedCents } from "./balance.js"
import { recordEntry } from "./ledger.js"

export const MAX_DEPOSIT_CENTS = 10_000_000

async function snapshot(userId: string, balanceCents: number) {
  const committed = await committedCents(db, userId)
  return {
    balanceCents,
    committedCents: committed,
    availableCents: balanceCents - committed,
  }
}

export async function getWallet(userId: string) {
  const [user] = await db
    .select({ balanceCents: users.balanceCents })
    .from(users)
    .where(eq(users.id, userId))
  if (!user) throw new AppError(401, "UNAUTHENTICATED", "Log in to continue.")
  return snapshot(userId, user.balanceCents)
}

export async function deposit(userId: string, amountCents: number) {
  // The sum is done in the database, so simultaneous deposits are not lost.
  // The balance and the ledger row are written together, in the same transaction
  const balanceCents = await db.transaction(async (tx) => {
    const [user] = await tx
      .update(users)
      .set({ balanceCents: sql`${users.balanceCents} + ${amountCents}` })
      .where(eq(users.id, userId))
      .returning({ balanceCents: users.balanceCents })
    if (!user) throw new AppError(401, "UNAUTHENTICATED", "Log in to continue.")
    await recordEntry(tx, {
      userId,
      kind: "deposit",
      amountCents,
      balanceAfterCents: user.balanceCents,
    })
    return user.balanceCents
  })
  return snapshot(userId, balanceCents)
}
