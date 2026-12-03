-- Phase 5: monthly loan dues, EMI payments, outstanding principal (D-069..D-075)
CREATE TYPE "LoanDueStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

ALTER TABLE "loans" ADD COLUMN "outstanding_principal" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "loans" ADD COLUMN "closed_at" TIMESTAMPTZ;
-- Loans disbursed before this migration still owe their whole principal.
UPDATE "loans" SET "outstanding_principal" = "principal_amount" WHERE "status" = 'DISBURSED';
ALTER TABLE "loans" ADD CONSTRAINT "loan_outstanding_range" CHECK ("outstanding_principal" >= 0 AND "outstanding_principal" <= "principal_amount");

CREATE TABLE "loan_dues" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "loan_id" UUID NOT NULL,
  "due_month" DATE NOT NULL,
  "due_date" DATE NOT NULL,
  "opening_principal" DECIMAL(14,2) NOT NULL,
  "interest_due" DECIMAL(14,2) NOT NULL,
  "principal_due" DECIMAL(14,2) NOT NULL,
  "account_count" INTEGER NOT NULL,
  "status" "LoanDueStatus" NOT NULL DEFAULT 'PENDING',
  "principal_paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "interest_paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "penalty_paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "paid_at" TIMESTAMPTZ,
  "cancelled_by_payment_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loan_dues_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loan_dues_loan_id_due_month_key" ON "loan_dues"("loan_id", "due_month");
CREATE INDEX "loan_dues_society_id_status_due_date_idx" ON "loan_dues"("society_id", "status", "due_date");
ALTER TABLE "loan_dues" ADD CONSTRAINT "loan_dues_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_dues" ADD CONSTRAINT "loan_dues_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_dues"
  ADD CONSTRAINT "ld_first_of_month" CHECK (EXTRACT(DAY FROM "due_month") = 1),
  ADD CONSTRAINT "ld_amounts" CHECK ("opening_principal" > 0 AND "interest_due" >= 0 AND "principal_due" > 0 AND "principal_due" <= "opening_principal"),
  ADD CONSTRAINT "ld_accounts" CHECK ("account_count" >= 1),
  ADD CONSTRAINT "ld_paid_has_amounts" CHECK ("status" <> 'PAID' OR ("principal_paid" >= "principal_due" AND "paid_at" IS NOT NULL)),
  ADD CONSTRAINT "ld_pending_nothing_paid" CHECK ("status" <> 'PENDING' OR ("principal_paid" = 0 AND "interest_paid" = 0 AND "penalty_paid" = 0));

CREATE TABLE "loan_payments" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "loan_id" UUID NOT NULL,
  "due_id" UUID NOT NULL,
  "member_id" UUID NOT NULL,
  "responsible_master_member_id" UUID NOT NULL,
  "principal_amount" DECIMAL(14,2) NOT NULL,
  "interest_amount" DECIMAL(14,2) NOT NULL,
  "payment_date" DATE NOT NULL,
  "payment_mode" "PaymentMode" NOT NULL,
  "transaction_reference" TEXT,
  "proof_key" TEXT,
  "status" "PaymentStatus" NOT NULL,
  "submitted_by" UUID NOT NULL,
  "recorded_by_admin" BOOLEAN NOT NULL DEFAULT false,
  "batch_id" UUID,
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ,
  "rejection_reason" TEXT,
  "reversal_reason" TEXT,
  "ledger_transaction_id" UUID,
  "penalty_computed" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "penalty_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "penalty_reason" TEXT,
  "penalty_adjusted_by" UUID,
  "penalty_ledger_transaction_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "loan_payments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loan_payments_ledger_transaction_id_key" ON "loan_payments"("ledger_transaction_id");
CREATE UNIQUE INDEX "loan_payments_penalty_ledger_transaction_id_key" ON "loan_payments"("penalty_ledger_transaction_id");
CREATE INDEX "loan_payments_society_id_status_idx" ON "loan_payments"("society_id", "status");
CREATE INDEX "loan_payments_loan_id_payment_date_idx" ON "loan_payments"("loan_id", "payment_date");
CREATE INDEX "loan_payments_due_id_idx" ON "loan_payments"("due_id");
CREATE INDEX "loan_payments_batch_id_idx" ON "loan_payments"("batch_id");
ALTER TABLE "loan_payments" ADD CONSTRAINT "loan_payments_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_payments" ADD CONSTRAINT "loan_payments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_payments" ADD CONSTRAINT "loan_payments_due_id_fkey" FOREIGN KEY ("due_id") REFERENCES "loan_dues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_payments"
  ADD CONSTRAINT "lp_amounts" CHECK ("principal_amount" > 0 AND "interest_amount" >= 0 AND "penalty_amount" >= 0),
  ADD CONSTRAINT "lp_confirmed_has_ledger" CHECK ("status" <> 'CONFIRMED' OR "ledger_transaction_id" IS NOT NULL);
-- At most one open (pending) or confirmed payment per monthly due.
CREATE UNIQUE INDEX "loan_payments_one_active_per_due" ON "loan_payments" ("due_id") WHERE "status" IN ('PENDING_APPROVAL', 'CONFIRMED');
