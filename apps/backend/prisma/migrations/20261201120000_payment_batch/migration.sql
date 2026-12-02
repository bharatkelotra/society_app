-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "batch_id" UUID;

-- CreateIndex
CREATE INDEX "payments_batch_id_idx" ON "payments"("batch_id");

