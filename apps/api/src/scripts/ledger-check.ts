// Checks that each user's balance matches the sum of their ledger.
// Usage: pnpm --filter api ledger:check (exits with code 1 if any does not match)
import { pool } from "../db/client.js"
import { verifyLedger } from "../wallet/ledger.js"

try {
  const mismatches = await verifyLedger()
  if (mismatches.length === 0) {
    console.log("ledger ok: every user's balance matches the sum")
  } else {
    console.error(
      `${mismatches.length} user(s) with a balance that differs from the ledger:`,
    )
    for (const m of mismatches) console.error(m)
    process.exitCode = 1
  }
} finally {
  await pool.end()
}
