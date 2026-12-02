-- AlterEnum
ALTER TYPE "LedgerType" ADD VALUE 'PENALTY';

-- AlterTable
ALTER TABLE "monthly_collections" ADD COLUMN     "penalty_paid" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "penalty_adjusted_by" UUID,
ADD COLUMN     "penalty_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "penalty_computed" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "penalty_ledger_transaction_id" UUID,
ADD COLUMN     "penalty_reason" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "payments_penalty_ledger_transaction_id_key" ON "payments"("penalty_ledger_transaction_id");


-- ---------- Late-payment penalty rules (D-056) ----------
ALTER TABLE "monthly_collections" ADD CONSTRAINT "mc_penalty_nonneg" CHECK ("penalty_paid" >= 0);

ALTER TABLE "payments"
  ADD CONSTRAINT "pay_penalty_nonneg" CHECK ("penalty_computed" >= 0 AND "penalty_amount" >= 0),
  -- Whenever the charged penalty differs from the calculated one, a reason must be on record.
  ADD CONSTRAINT "pay_penalty_adjustment_has_reason" CHECK (
    "penalty_amount" = "penalty_computed" OR ("penalty_reason" IS NOT NULL AND length(trim("penalty_reason")) >= 3)
  );

-- The last date to pay is the 10th (was the 5th): move the setting and every existing due row.
UPDATE "society_settings" SET "value" = '10'::jsonb, "updated_at" = now() WHERE "key" = 'collection_due_day';
UPDATE "monthly_collections" SET "due_date" = "collection_month" + 9;

-- Penalty per member per day: INR 10 (society setting).
INSERT INTO "society_settings" ("id", "society_id", "key", "value", "updated_at")
SELECT gen_random_uuid(), s."id", 'penalty_per_day', '"10.00"'::jsonb, now() FROM "societies" s
ON CONFLICT ("society_id", "key") DO NOTHING;
