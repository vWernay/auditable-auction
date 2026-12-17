CREATE OR REPLACE FUNCTION "wallet_entries_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'wallet_entries is append-only (% is not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;
