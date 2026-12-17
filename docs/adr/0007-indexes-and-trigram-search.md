# 0007. Listing indexes and search with pg_trgm

## Context

The listings (catalog, auctioneer dashboard, "My bids") filtered and sorted without a dedicated index, and search with `ILIKE '%text%'` scanned the whole table. With few lots this does not show, but it grows with volume.

## Decision

One migration (`0003_indexes_trgm`) creates the `pg_trgm` extension and these indexes:

| Index                         | Columns                                                 | Serves                                  |
| ----------------------------- | ------------------------------------------------------- | --------------------------------------- |
| `bids_bidder_lot_idx`         | `bids (bidder_id, lot_id)`                              | "My bids"                               |
| `lots_auctioneer_created_idx` | `lots (auctioneer_id, created_at desc, id)`             | Auctioneer dashboard and total received |
| `lots_showcase_created_idx`   | `lots (created_at desc, id) where cancelled_at is null` | Catalog with no filter, and search      |
| `lots_showcase_ends_idx`      | `lots (ends_at, id) where cancelled_at is null`         | Catalog "live" and "ended"              |
| `lots_title_trgm_idx`         | GIN `title gin_trgm_ops`                                | Search by title                         |
| `lots_set_trgm_idx`           | GIN `(attributes->>'set') gin_trgm_ops`                 | Search by set                           |
| `receipts_winner_idx`         | `receipts (winner_id)`                                  | A winner's receipts                     |

Details that matter:
- The indexes on `created_at` use plain `desc` (nulls first), the same as the queries' `ORDER BY`. With `NULLS LAST`, the planner does not use the index for sorting.
- No current query reads `receipts` by `winner_id`; the index covers the foreign key and the wallet ledger.
- `lots_pending_settlement_idx` (which already existed) serves the settlement worker.

## How it was measured

`pnpm --filter api db:bench` creates the `auction_bench` database with 20 thousand lots, about 63 thousand bids and 10 thousand receipts, and prints the `EXPLAIN (ANALYZE, BUFFERS)` of each query. The script's queries are copies of the app's: if the app changes, the script has to change with it. The data is synthetic (the MACs are fake) and the times come from a development machine, so they are an order of magnitude only.

Execution time (ms), before and after the migration. The two databases were generated in separate runs, with random data of the same size:

| Query                              | Before (plan)   | After (plan)                                   |
| ---------------------------------- | --------------- | ---------------------------------------------- |
| Catalog: live                      | 8.0 (Seq Scan)  | 0.2 (Index Scan `lots_showcase_ends_idx`)      |
| Catalog: ended                     | 12.3 (Seq Scan) | 0.3 (Index Scan Backward)                      |
| Catalog: no filter                 | 21.9 (Seq Scan) | 0.3 (Index Scan `lots_showcase_created_idx`)   |
| Catalog: search with a common term | 27.9 (Seq Scan) | 0.9 (scans the `created_at` index and filters) |
| Catalog: search with a rare term   | not measured    | 1.4 (Bitmap Index Scan trigram)                |
| Auctioneer dashboard: lots         | 8.9 (Seq Scan)  | 0.2 (Index Scan)                               |
| My bids                            | 6.4 (Seq Scan)  | 0.2 (Bitmap Index Scan)                        |
| Winner's receipts                  | 0.9 (Seq Scan)  | 0.1 (Bitmap Index Scan)                        |

## What still uses a Seq Scan

- **Auctioneer's total received:** it sums all of their receipts; the plan still scans `receipts` (2.4 ms). The work is proportional to the result.
- **Pagination count** (`count(*)` of the "live" filter): it reads every matching row (6 ms). Counting is the cost of pagination with `total`; see ADR 0008.
- **Settlement worker:** the planner picks a Seq Scan (4.6 ms) instead of the partial index `lots_pending_settlement_idx`. In the synthetic database almost all ended lots are already settled, and the planner cannot tell that from the statistics. It was not confirmed how the plan behaves in production.
- **Search with a common term:** when the term matches many rows, the planner walks the sort index and filters, instead of using trigram. That is the right plan for this case.

## Consequences

- Each extra index costs space and writes. The ones on `lots` are touched on every lot update (each bid changes `leader_id`, which already had an index).
- The migration requires permission for `CREATE EXTENSION`. The Compose `postgres:17-alpine` ships `pg_trgm`.
- The `src/db/indexes.test.ts` test checks that the indexes exist and that the queries use them (with seq scan turned off, because on a small test database the planner prefers to scan the table).
