import { sql } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { db } from "./client.js"

// With little data the planner prefers scanning the table; turning off seq scan
// shows whether the index serves the query.
async function planWithoutSeqScan(query: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`)
    const result = await tx.execute(sql.raw(`explain ${query}`))
    return result.rows.map((row) => String(row["QUERY PLAN"])).join("\n")
  })
}

describe("listing indexes", () => {
  it("all expected indexes and the pg_trgm extension exist", async () => {
    const result = await db.execute(
      sql`select indexname from pg_indexes where schemaname = 'public'`,
    )
    const names = result.rows.map((row) => row.indexname)
    expect(names).toEqual(
      expect.arrayContaining([
        "bids_bidder_lot_idx",
        "lots_auctioneer_created_idx",
        "lots_showcase_created_idx",
        "lots_showcase_ends_idx",
        "lots_title_trgm_idx",
        "lots_set_trgm_idx",
        "receipts_winner_idx",
      ]),
    )
    const ext = await db.execute(
      sql`select 1 from pg_extension where extname = 'pg_trgm'`,
    )
    expect(ext.rows).toHaveLength(1)
  })

  it("text search uses the trigram indexes", async () => {
    const plan = await planWithoutSeqScan(
      `select * from lots where title ilike '%lotus%' or attributes->>'set' ilike '%lotus%'`,
    )
    expect(plan).toContain("lots_title_trgm_idx")
    expect(plan).toContain("lots_set_trgm_idx")
  })

  it("'My bids' uses the bids-by-bidder index", async () => {
    const plan = await planWithoutSeqScan(
      `select lot_id, max(amount_cents) from bids
       where bidder_id = '00000000-0000-4000-8000-000000000000' group by lot_id`,
    )
    expect(plan).toContain("bids_bidder_lot_idx")
  })

  it("the auctioneer dashboard reads lots in index order", async () => {
    const plan = await planWithoutSeqScan(
      `select * from lots where auctioneer_id = '00000000-0000-4000-8000-000000000000'
       order by created_at desc, id limit 20`,
    )
    expect(plan).toContain("lots_auctioneer_created_idx")
    expect(plan).not.toContain("Sort")
  })

  it("the catalog orders by the partial indexes", async () => {
    const plan = await planWithoutSeqScan(
      `select * from lots where cancelled_at is null order by created_at desc, id limit 20`,
    )
    expect(plan).toContain("lots_showcase_created_idx")
  })

  it("a winner's receipts use the winner_id index", async () => {
    const plan = await planWithoutSeqScan(
      `select * from receipts where winner_id = '00000000-0000-4000-8000-000000000000'`,
    )
    expect(plan).toContain("receipts_winner_idx")
  })
})
