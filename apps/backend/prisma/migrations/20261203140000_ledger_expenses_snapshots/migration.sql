-- Phase 6: expenses, expense categories, immutable monthly snapshots (D-082..D-085)
CREATE TYPE "ExpenseStatus" AS ENUM ('POSTED', 'REVERSED');

CREATE TABLE "expense_categories" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "expense_categories_society_id_name_key" ON "expense_categories"("society_id", "name");
CREATE UNIQUE INDEX "expense_categories_society_lower_name" ON "expense_categories"("society_id", lower("name"));

CREATE TABLE "expenses" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "expense_date" DATE NOT NULL,
  "payee" TEXT,
  "description" TEXT NOT NULL,
  "proof_key" TEXT,
  "status" "ExpenseStatus" NOT NULL DEFAULT 'POSTED',
  "ledger_transaction_id" UUID NOT NULL,
  "created_by" UUID NOT NULL,
  "reversal_reason" TEXT,
  "reversed_by" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "expenses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "expenses_amount_positive" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "expenses_ledger_transaction_id_key" ON "expenses"("ledger_transaction_id");
CREATE INDEX "expenses_society_id_expense_date_idx" ON "expenses"("society_id", "expense_date");
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "monthly_snapshots" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "snapshot_month" DATE NOT NULL,
  "version" INTEGER NOT NULL,
  "period_start" DATE NOT NULL,
  "period_end" DATE NOT NULL,
  "opening_cash" DECIMAL(14,2) NOT NULL,
  "collections_received" DECIMAL(14,2) NOT NULL,
  "penalties_received" DECIMAL(14,2) NOT NULL,
  "emi_principal_received" DECIMAL(14,2) NOT NULL,
  "emi_interest_received" DECIMAL(14,2) NOT NULL,
  "other_income" DECIMAL(14,2) NOT NULL,
  "loans_disbursed" DECIMAL(14,2) NOT NULL,
  "expenses_paid" DECIMAL(14,2) NOT NULL,
  "other_payments" DECIMAL(14,2) NOT NULL,
  "opening_balance_entries" DECIMAL(14,2) NOT NULL,
  "adjustments_net" DECIMAL(14,2) NOT NULL,
  "reversals_net" DECIMAL(14,2) NOT NULL,
  "closing_cash" DECIMAL(14,2) NOT NULL,
  "outstanding_principal" DECIMAL(14,2) NOT NULL,
  "generated_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "monthly_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ms_first_of_month" CHECK (EXTRACT(DAY FROM "snapshot_month") = 1),
  CONSTRAINT "ms_version_positive" CHECK ("version" >= 1),
  CONSTRAINT "ms_closing_adds_up" CHECK ("closing_cash" = "opening_cash" + "collections_received" + "penalties_received" + "emi_principal_received" + "emi_interest_received" + "other_income" - "loans_disbursed" - "expenses_paid" - "other_payments" + "opening_balance_entries" + "adjustments_net" + "reversals_net")
);
CREATE UNIQUE INDEX "monthly_snapshots_society_id_snapshot_month_version_key" ON "monthly_snapshots"("society_id", "snapshot_month", "version");

CREATE OR REPLACE FUNCTION forbid_snapshot_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'monthly_snapshots is immutable (% not allowed); generate a new version instead', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER monthly_snapshots_no_update_delete BEFORE UPDATE OR DELETE ON "monthly_snapshots" FOR EACH ROW EXECUTE FUNCTION forbid_snapshot_change();
CREATE TRIGGER monthly_snapshots_no_truncate BEFORE TRUNCATE ON "monthly_snapshots" FOR EACH STATEMENT EXECUTE FUNCTION forbid_snapshot_change();
