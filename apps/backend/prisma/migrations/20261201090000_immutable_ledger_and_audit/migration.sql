-- Data-integrity rules for the append-only tables (specs/02-data-model.md, specs/03-financial-rules.md).

-- ---------- financial_transactions: shape constraints ----------
ALTER TABLE "financial_transactions"
  ADD CONSTRAINT "ft_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "ft_split_matches_amount" CHECK (
    ("principal_amount" IS NULL AND "interest_amount" IS NULL)
    OR (COALESCE("principal_amount", 0) + COALESCE("interest_amount", 0) = "amount")
  ),
  ADD CONSTRAINT "ft_reversal_link" CHECK (
    ("transaction_type" = 'REVERSAL') = ("reversal_of_transaction_id" IS NOT NULL)
  );

-- ---------- immutability ----------
CREATE OR REPLACE FUNCTION forbid_audit_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% not allowed)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION forbid_audit_change();

CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_audit_change();

-- Ledger: DELETE never; UPDATE only to flip status POSTED -> REVERSED with every other column unchanged.
CREATE OR REPLACE FUNCTION guard_ledger_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."status" = 'POSTED' AND NEW."status" = 'REVERSED'
     AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'financial_transactions is append-only (% not allowed); post a reversal or adjustment instead', TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER financial_transactions_guard
  BEFORE UPDATE OR DELETE ON "financial_transactions"
  FOR EACH ROW EXECUTE FUNCTION guard_ledger_change();

CREATE TRIGGER financial_transactions_no_truncate
  BEFORE TRUNCATE ON "financial_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION guard_ledger_change();
