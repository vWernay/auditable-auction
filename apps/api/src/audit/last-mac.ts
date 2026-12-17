import { desc, eq } from "drizzle-orm"
import type { DbOrTx } from "../db/client.js"
import { bids } from "../db/schema.js"
import { chain } from "./index.js"

// MAC of the lot's last bid, or the initial link when there are no bids yet
export async function lastMac(
  executor: DbOrTx,
  lot: Parameters<typeof chain.genesis>[0] & { id: string },
) {
  const [last] = await executor
    .select({ mac: bids.mac })
    .from(bids)
    .where(eq(bids.lotId, lot.id))
    .orderBy(desc(bids.seq))
    .limit(1)
  return last?.mac ?? chain.genesis(lot)
}
