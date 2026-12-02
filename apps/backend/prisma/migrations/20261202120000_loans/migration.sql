
-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'DISBURSED', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "loans" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "loan_number" TEXT NOT NULL,
    "beneficiary_member_id" UUID NOT NULL,
    "responsible_master_member_id" UUID NOT NULL,
    "principal_amount" DECIMAL(14,2) NOT NULL,
    "emi_amount" DECIMAL(14,2) NOT NULL,
    "interest_rate_monthly" DECIMAL(5,2) NOT NULL,
    "total_installments" INTEGER NOT NULL,
    "loan_date" DATE NOT NULL,
    "first_due_date" DATE,
    "disbursement_date" DATE,
    "status" "LoanStatus" NOT NULL DEFAULT 'REQUESTED',
    "notes" TEXT,
    "requested_by" UUID NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "disbursed_by" UUID,
    "disbursed_at" TIMESTAMPTZ,
    "rejection_reason" TEXT,
    "cancellation_reason" TEXT,
    "disbursement_ledger_transaction_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_restructures" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "changed_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_restructures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loans_disbursement_ledger_transaction_id_key" ON "loans"("disbursement_ledger_transaction_id");

-- CreateIndex
CREATE INDEX "loans_society_id_status_idx" ON "loans"("society_id", "status");

-- CreateIndex
CREATE INDEX "loans_beneficiary_member_id_idx" ON "loans"("beneficiary_member_id");

-- CreateIndex
CREATE INDEX "loans_responsible_master_member_id_idx" ON "loans"("responsible_master_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "loans_society_id_loan_number_key" ON "loans"("society_id", "loan_number");

-- CreateIndex
CREATE INDEX "loan_restructures_loan_id_idx" ON "loan_restructures"("loan_id");

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_beneficiary_member_id_fkey" FOREIGN KEY ("beneficiary_member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_responsible_master_member_id_fkey" FOREIGN KEY ("responsible_master_member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_restructures" ADD CONSTRAINT "loan_restructures_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------- Loan integrity rules (D-059…D-063) ----------
ALTER TABLE "loans"
  ADD CONSTRAINT "loan_principal_positive" CHECK ("principal_amount" > 0),
  -- The EMI is the minimum principal repaid per month: positive and never more than the principal.
  ADD CONSTRAINT "loan_emi_range" CHECK ("emi_amount" > 0 AND "emi_amount" <= "principal_amount"),
  ADD CONSTRAINT "loan_rate_range" CHECK ("interest_rate_monthly" >= 0 AND "interest_rate_monthly" <= 100),
  ADD CONSTRAINT "loan_installments_positive" CHECK ("total_installments" > 0),
  ADD CONSTRAINT "loan_master_not_beneficiary" CHECK ("beneficiary_member_id" <> "responsible_master_member_id"),
  -- Money only leaves once: a disbursed (or closed) loan has its date, who did it and its ledger entry.
  ADD CONSTRAINT "loan_disbursed_has_ledger" CHECK (
    "status" NOT IN ('DISBURSED', 'CLOSED')
    OR ("disbursement_date" IS NOT NULL AND "disbursement_ledger_transaction_id" IS NOT NULL AND "disbursed_by" IS NOT NULL)
  ),
  ADD CONSTRAINT "loan_approved_has_approver" CHECK (
    "status" IN ('REQUESTED', 'REJECTED', 'CANCELLED') OR ("approved_by" IS NOT NULL AND "approved_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "loan_rejected_has_reason" CHECK ("status" <> 'REJECTED' OR "rejection_reason" IS NOT NULL),
  ADD CONSTRAINT "loan_cancelled_has_reason" CHECK ("status" <> 'CANCELLED' OR "cancellation_reason" IS NOT NULL);

-- The restructure history is append-only.
CREATE OR REPLACE FUNCTION forbid_loan_restructure_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'loan_restructures is append-only (% not allowed)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER loan_restructures_no_update_delete
  BEFORE UPDATE OR DELETE ON "loan_restructures"
  FOR EACH ROW EXECUTE FUNCTION forbid_loan_restructure_change();

-- Default loan settings for every existing society: 1% per month interest, loans fall due on the 10th.
INSERT INTO "society_settings" ("id", "society_id", "key", "value", "updated_at")
SELECT gen_random_uuid(), s."id", 'loan_interest_rate_monthly', '"1.00"'::jsonb, now() FROM "societies" s
ON CONFLICT ("society_id", "key") DO NOTHING;
INSERT INTO "society_settings" ("id", "society_id", "key", "value", "updated_at")
SELECT gen_random_uuid(), s."id", 'loan_due_day', '10'::jsonb, now() FROM "societies" s
ON CONFLICT ("society_id", "key") DO NOTHING;
