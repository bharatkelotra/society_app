-- D-063 revised: a master may be both borrower and responsible master of a loan.
ALTER TABLE "loans" DROP CONSTRAINT IF EXISTS "loan_master_not_beneficiary";
