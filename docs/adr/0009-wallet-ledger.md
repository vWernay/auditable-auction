# 0009. Append-only wallet ledger

## Context

Each user's balance was a single number (`users.balance_cents`), changed by deposits and by settlement. There was no way to see where the balance came from, or to check that it was right.

## Decision

- A `wallet_entries` table, with one row per movement: `kind` (`opening`, `deposit`, `lot_debit`, `lot_credit`, `adjustment`), signed `amount_cents`, `balance_after_cents` (the balance right after the movement) and `lot_id` when there is a lot.
- Each row is written **in the same transaction** that changes `users.balance_cents`: on deposit and on settlement (debit of the winner and credit of the auctioneer). The new balance comes from the `RETURNING` of the `UPDATE`, which already holds the user row lock.
- The table is append-only: a trigger rejects `UPDATE` and `DELETE`. Constraints reject a zero amount, a negative balance and the wrong sign for the kind (for example, a positive `lot_debit`).
- The migration creates an `opening` row for each balance that already existed, so the ledger sum matches the balance. The seed, which resets the demo balances, writes the difference as `adjustment`.
- `lot_id` has no foreign key, so the ledger survives the removal of a lot (only the seed removes lots).
- The invariant (balance = ledger sum = `balance_after_cents` of the last row) is checked by `verifyLedger()` and by the `pnpm --filter api ledger:check` script. The tests run simultaneous deposits and settlements and check the invariant afterwards.
- `GET /api/wallet/entries` (paginated) serves the user's own ledger: the bidder sees deposits and wins; the auctioneer sees sales.

## Consequences

- **The invariant is not enforced by the database.** Whoever changes `users.balance_cents` directly in the database, without going through the code, breaks the equality; the check detects it but does not prevent it. The trigger protects the ledger rows, not the balance.
- A superuser can disable the trigger. The ledger is not signed (unlike the bid chain, ADR 0006).
- Any new code that touches the balance must write the row. Today there are three places: deposit, settlement and the seed.
- Tests that set the balance directly on the table (a shortcut to build scenarios) leave those users' ledger without rows; only the ledger tests use real deposits.
- The ledger grows without limit; the listing is paginated and indexed by `(user_id, id desc)`.
