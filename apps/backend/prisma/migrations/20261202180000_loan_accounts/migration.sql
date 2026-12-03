-- Loans are taken against a number of member accounts (D-066). Limit per account is a society setting.
ALTER TABLE "loans" ADD COLUMN "account_count" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "loans" ADD CONSTRAINT "loan_account_count_positive" CHECK ("account_count" >= 1);
