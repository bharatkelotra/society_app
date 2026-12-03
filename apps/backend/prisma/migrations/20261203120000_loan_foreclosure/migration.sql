-- Early closure (foreclosure) of a loan by the Admin (D-077)
ALTER TABLE "loans" ADD COLUMN "foreclosed_at" TIMESTAMPTZ;
ALTER TABLE "loans" ADD COLUMN "foreclosed_by" UUID;
ALTER TABLE "loans" ADD COLUMN "foreclosure_reason" TEXT;
ALTER TABLE "loan_payments" ADD COLUMN "foreclosure" BOOLEAN NOT NULL DEFAULT false;
