# 0006. Audit chain v2, versioned per lot

## Context

The HMAC chain covered the bids, but not the lot's end time, nor cancellation and settlement. Changing `ends_at` in the database, or clearing `cancelled_at` to resurrect a cancelled lot, went unnoticed, and the README did not say so. Changing the formula invalidates the chains that already exist, and recomputing the old MACs would require the key and trusting the current state of the database.

## Decision

- **v2:** `genesis` includes the original end time; each bid stores `ends_at_after` (the end time that resulted from it) and includes it in the MAC; `head_mac` includes `ends_at`, `cancelled_at` and `settled_at`. Cancellation and settlement recompute `head_mac` in the same transaction that writes the date.
- **Versioning:** `lots.chain_version` (database default: 1). The code picks the formula by the lot's version, both to verify and to store new bids. New lots get 2 explicitly.
- The audit also checks `lots.ends_at` against the last bid's `ends_at_after` (or `original_ends_at`).
- Rejected alternative: run the migration and redo the seed. It would work for demo data, but it does not show care for existing data.

## Consequences

- Changing the end time, the original end time, cancellation or settlement is now detected on v2 lots.
- v1 lots stay as they were, with the same limits as before; the page warns about it and the README lists the difference.
- The code keeps both formulas. A test recomputes v1 outside the new code to make sure it did not change.
- `head_mac` and the fingerprint change on settlement and on cancellation. The receipt stores the head already including the settlement.
- Removing v1 from the code will only be possible once there are no v1 lots left.
