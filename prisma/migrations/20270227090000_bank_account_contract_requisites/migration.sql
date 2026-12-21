-- Our other bank accounts in a contract (src/lib/clm/our-bank-accounts.ts, owner 2026-12-20): a contract's
-- «Tərəflərin rekvizitləri» prints the correspondent account and the bank's VÖEN, so a second account carries them too.
-- Two nullable columns: additive, every row and every reader as before.
ALTER TABLE "bank_accounts" ADD COLUMN "corrAccount" TEXT;
ALTER TABLE "bank_accounts" ADD COLUMN "bankVoen" TEXT;
