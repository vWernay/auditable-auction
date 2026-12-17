# 0008. Limit and offset pagination on the listings

## Context

The catalog already paginated, but the auctioneer dashboard and "My bids" returned all lots at once. Also, the dashboard totals ("open", "sold") and the "My bids" filter were computed in the browser over the full list, which stops working when the list comes in pages.

## Decision

- `GET /api/auctioneer/lots` and `GET /api/bidder/lots` accept `limit` (1 to 100, default 20) and `offset` (default 0), like `GET /api/lots`.
- The response carries `total` (of all items matching the filter) and `counts`. The total received and the counts are computed in the database over **all** of the user's lots, never just the page.
- The "My bids" filter (`filter=all|ongoing|won|lost`) moved to the server, and `counts` carries the number for each filter (shown on the tabs).
- The order is stable: `created_at desc, id` on the dashboard and `ends_at desc, id` on "My bids".
- The indexes behind these queries are in ADR 0007.
- Pages of 10 items on the front end; the API accepts up to 100.
- On the `db:bench` database (ADR 0007), the page and the counts of "My bids" for a bidder with 53 bids use `bids_bidder_lot_idx` and the primary key of `lots`, at about 1 to 2 ms each.

## Consequences

- **Offset has a growing cost.** Deep pages read and discard the previous rows. For the volume expected from one auctioneer or bidder this does not weigh; cursor pagination (`created_at, id`) would be the next step if it did.
- **It can repeat or skip items** if the list changes between two pages (a new lot pushes the others down). The screen reloads every 15 s.
- **Each page runs more than one query** (the page, the counts and, on "My bids", the highest bid of the page's items).
- A `limit` above 100 is rejected (400), so nobody downloads everything at once through these routes.
