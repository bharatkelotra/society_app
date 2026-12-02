-- CreateEnum
CREATE TYPE "CollectionStatus" AS ENUM ('PENDING', 'PAID');

-- CreateEnum
CREATE TYPE "PaymentType" AS ENUM ('COLLECTION', 'EMI');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING_APPROVAL', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'REVERSED');

-- CreateTable
CREATE TABLE "contribution_rates" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contribution_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_collections" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "collection_month" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "expected_amount" DECIMAL(14,2) NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" "CollectionStatus" NOT NULL DEFAULT 'PENDING',
    "paid_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monthly_collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "payment_type" "PaymentType" NOT NULL DEFAULT 'COLLECTION',
    "collection_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "payment_date" DATE NOT NULL,
    "payment_mode" "PaymentMode" NOT NULL,
    "transaction_reference" TEXT,
    "proof_key" TEXT,
    "status" "PaymentStatus" NOT NULL,
    "submitted_by" UUID NOT NULL,
    "recorded_by_admin" BOOLEAN NOT NULL DEFAULT false,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "rejection_reason" TEXT,
    "reversal_reason" TEXT,
    "ledger_transaction_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contribution_rates_society_id_effective_from_key" ON "contribution_rates"("society_id", "effective_from");

-- CreateIndex
CREATE INDEX "monthly_collections_society_id_collection_month_idx" ON "monthly_collections"("society_id", "collection_month");

-- CreateIndex
CREATE INDEX "monthly_collections_member_id_idx" ON "monthly_collections"("member_id");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_collections_society_id_member_id_collection_month_key" ON "monthly_collections"("society_id", "member_id", "collection_month");

-- CreateIndex
CREATE UNIQUE INDEX "payments_ledger_transaction_id_key" ON "payments"("ledger_transaction_id");

-- CreateIndex
CREATE INDEX "payments_society_id_status_idx" ON "payments"("society_id", "status");

-- CreateIndex
CREATE INDEX "payments_member_id_payment_date_idx" ON "payments"("member_id", "payment_date");

-- CreateIndex
CREATE INDEX "payments_collection_id_idx" ON "payments"("collection_id");

-- AddForeignKey
ALTER TABLE "contribution_rates" ADD CONSTRAINT "contribution_rates_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_collections" ADD CONSTRAINT "monthly_collections_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_collections" ADD CONSTRAINT "monthly_collections_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "monthly_collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------- Phase 3 integrity rules (specs/02-data-model.md, specs/03-financial-rules.md) ----------
ALTER TABLE "contribution_rates"
  ADD CONSTRAINT "cr_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "cr_first_of_month" CHECK (EXTRACT(DAY FROM "effective_from") = 1);

ALTER TABLE "monthly_collections"
  ADD CONSTRAINT "mc_first_of_month" CHECK (EXTRACT(DAY FROM "collection_month") = 1),
  ADD CONSTRAINT "mc_expected_positive" CHECK ("expected_amount" > 0),
  ADD CONSTRAINT "mc_paid_within_expected" CHECK ("paid_amount" >= 0 AND "paid_amount" <= "expected_amount"),
  -- Full-month payments only (D-045): a month is either unpaid or fully paid.
  ADD CONSTRAINT "mc_paid_is_all_or_nothing" CHECK (
    ("status" = 'PENDING' AND "paid_amount" = 0) OR ("status" = 'PAID' AND "paid_amount" = "expected_amount")
  );

ALTER TABLE "payments"
  ADD CONSTRAINT "pay_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "pay_collection_requires_collection_id" CHECK ("payment_type" <> 'COLLECTION' OR "collection_id" IS NOT NULL),
  ADD CONSTRAINT "pay_confirmed_has_ledger" CHECK ("status" NOT IN ('CONFIRMED') OR "ledger_transaction_id" IS NOT NULL);

-- At most one open (pending) or confirmed payment per due month: prevents double-paying and duplicate claims.
CREATE UNIQUE INDEX "payments_one_active_per_collection"
  ON "payments" ("collection_id") WHERE "status" IN ('PENDING_APPROVAL', 'CONFIRMED');

-- Backfill: every existing society gets an initial contribution rate (from its setting, default 500.00) effective since 2000-01-01.
INSERT INTO "contribution_rates" ("id", "society_id", "effective_from", "amount")
SELECT gen_random_uuid(), s."id", DATE '2000-01-01',
       COALESCE((SELECT NULLIF(trim(both '"' from ss."value"::text), '')::numeric
                 FROM "society_settings" ss WHERE ss."society_id" = s."id" AND ss."key" = 'monthly_contribution_amount'), 500.00)
FROM "societies" s;
