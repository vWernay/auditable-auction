export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://auction:auction@localhost:5432/auction_test"

export const TEST_SECRET = "t".repeat(64)
