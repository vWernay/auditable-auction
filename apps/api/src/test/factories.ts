import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { CURRENT_CHAIN_VERSION } from "../audit/chain.js"
import { chain } from "../audit/index.js"
import { db } from "../db/client.js"
import { lots, users } from "../db/schema.js"

export const T0 = new Date("2026-10-23T12:00:00.000Z")
export const minutes = (n: number) => n * 60_000
export const addMs = (base: Date, ms: number) => new Date(base.getTime() + ms)

export async function resetDb() {
  await db.execute(
    sql`truncate table receipts, bids, lots, users restart identity cascade`,
  )
}

export async function createUser(
  overrides: Partial<typeof users.$inferInsert> = {},
) {
  const id = randomUUID()
  const [user] = await db
    .insert(users)
    .values({
      id,
      name: "Test",
      email: `${id}@example.com`,
      passwordHash: "x",
      role: "bidder",
      ...overrides,
    })
    .returning()
  return user
}

// Live lot between T0 and T0 + 1h, with a correct initial head_mac.
export async function createLot(
  auctioneerId: string,
  overrides: Partial<typeof lots.$inferInsert> = {},
) {
  const id = randomUUID()
  const startsAt = overrides.startsAt ?? T0
  const endsAt = overrides.endsAt ?? addMs(startsAt, minutes(60))
  const startingBidCents = overrides.startingBidCents ?? 10_000
  const minIncrementCents = overrides.minIncrementCents ?? 500

  const [lot] = await db
    .insert(lots)
    .values({
      id,
      auctioneerId,
      scryfallId: "test",
      title: "Test card",
      imageUrl: "https://example.com/card.png",
      attributes: {},
      startingBidCents,
      minIncrementCents,
      startsAt,
      endsAt,
      originalEndsAt: endsAt,
      chainVersion: CURRENT_CHAIN_VERSION,
      headMac: chain.initialHeadMac({
        id,
        startingBidCents,
        minIncrementCents,
        startsAt,
        originalEndsAt: endsAt,
        chainVersion: overrides.chainVersion ?? CURRENT_CHAIN_VERSION,
      }),
      ...overrides,
    })
    .returning()
  return lot
}
