-- Phase 8: receipts and in-app notifications (D-091..D-094)
CREATE TYPE "ReceiptKind" AS ENUM ('CONTRIBUTION', 'LOAN_PAYMENT');
CREATE TYPE "ReceiptStatus" AS ENUM ('VALID', 'VOID');

CREATE TABLE "receipt_counters" (
  "society_id" UUID NOT NULL,
  "year" INTEGER NOT NULL,
  "last_no" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "receipt_counters_pkey" PRIMARY KEY ("society_id", "year")
);

CREATE TABLE "receipts" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "receipt_number" TEXT NOT NULL,
  "kind" "ReceiptKind" NOT NULL,
  "payment_id" UUID NOT NULL,
  "member_id" UUID NOT NULL,
  "member_name" TEXT NOT NULL,
  "member_code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "lines" JSONB NOT NULL,
  "total_amount" DECIMAL(14,2) NOT NULL,
  "payment_date" DATE NOT NULL,
  "payment_mode" TEXT NOT NULL,
  "transaction_reference" TEXT,
  "received_by" TEXT NOT NULL,
  "status" "ReceiptStatus" NOT NULL DEFAULT 'VALID',
  "void_reason" TEXT,
  "voided_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "receipts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "receipts_total_positive" CHECK ("total_amount" > 0),
  CONSTRAINT "receipts_void_has_reason" CHECK ("status" <> 'VOID' OR ("void_reason" IS NOT NULL AND "voided_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "receipts_society_id_receipt_number_key" ON "receipts"("society_id", "receipt_number");
CREATE UNIQUE INDEX "receipts_kind_payment_id_key" ON "receipts"("kind", "payment_id");
CREATE INDEX "receipts_society_id_member_id_idx" ON "receipts"("society_id", "member_id");
CREATE INDEX "receipts_society_id_created_at_idx" ON "receipts"("society_id", "created_at");

-- A receipt is never deleted; the only change allowed is VALID -> VOID with a reason.
CREATE OR REPLACE FUNCTION guard_receipt_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."status" = 'VALID' AND NEW."status" = 'VOID'
     AND (to_jsonb(NEW) - 'status' - 'void_reason' - 'voided_at') = (to_jsonb(OLD) - 'status' - 'void_reason' - 'voided_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'receipts are permanent (% not allowed); only VALID -> VOID is possible', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER receipts_guard BEFORE UPDATE OR DELETE ON "receipts" FOR EACH ROW EXECUTE FUNCTION guard_receipt_change();

CREATE TABLE "notifications" (
  "id" UUID NOT NULL,
  "society_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "related_type" TEXT,
  "related_id" TEXT,
  "dedupe_key" TEXT,
  "read_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notifications_user_id_dedupe_key_key" ON "notifications"("user_id", "dedupe_key");
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");
