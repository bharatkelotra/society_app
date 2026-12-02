-- CreateTable
CREATE TABLE "members" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "member_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile_number" TEXT NOT NULL,
    "master_member_id" UUID,
    "is_master" BOOLEAN NOT NULL DEFAULT false,
    "joining_date" DATE NOT NULL,
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_relationships" (
    "id" UUID NOT NULL,
    "society_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "master_member_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "members_society_id_status_idx" ON "members"("society_id", "status");

-- CreateIndex
CREATE INDEX "members_master_member_id_idx" ON "members"("master_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "members_society_id_member_code_key" ON "members"("society_id", "member_code");

-- CreateIndex
CREATE UNIQUE INDEX "members_society_id_mobile_number_key" ON "members"("society_id", "mobile_number");

-- CreateIndex
CREATE INDEX "member_relationships_member_id_idx" ON "member_relationships"("member_id");

-- CreateIndex
CREATE INDEX "member_relationships_master_member_id_idx" ON "member_relationships"("master_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_member_id_key" ON "users"("member_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_master_member_id_fkey" FOREIGN KEY ("master_member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_master_member_id_fkey" FOREIGN KEY ("master_member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- Phase 2 integrity rules (specs/02-data-model.md) ----------
-- A member can never be their own master.
ALTER TABLE "members"
  ADD CONSTRAINT "members_not_own_master" CHECK ("master_member_id" IS NULL OR "master_member_id" <> "id");

ALTER TABLE "member_relationships"
  ADD CONSTRAINT "mr_not_self" CHECK ("member_id" <> "master_member_id"),
  ADD CONSTRAINT "mr_dates_ordered" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");

-- At most one open (current) relationship per member.
CREATE UNIQUE INDEX "member_relationships_one_open_per_member"
  ON "member_relationships" ("member_id") WHERE "effective_to" IS NULL;

-- Relationship history is append-mostly: rows may only be closed (effective_to set), never deleted or rewritten.
CREATE OR REPLACE FUNCTION guard_member_relationship_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."effective_to" IS NULL AND NEW."effective_to" IS NOT NULL
     AND (to_jsonb(NEW) - 'effective_to') = (to_jsonb(OLD) - 'effective_to') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'member_relationships is history: rows can only be closed, not changed or deleted (% not allowed)', TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER member_relationships_guard
  BEFORE UPDATE OR DELETE ON "member_relationships"
  FOR EACH ROW EXECUTE FUNCTION guard_member_relationship_change();
