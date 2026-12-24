-- ERP card 023 (scripts/erp/README.md): who does what in «Склад» and «Бухгалтерия», and which account a document takes.
SET LOCAL lock_timeout = '3s';

-- One of six profiles on a person's row (src/lib/erp/access.ts); empty — what the role gives, as before.
ALTER TABLE "users" ADD COLUMN "erpProfile" TEXT;
ALTER TABLE "users" ADD CONSTRAINT "users_erpProfile_check"
  CHECK ("erpProfile" IS NULL OR "erpProfile" IN ('storekeeper', 'accountant', 'chief', 'sales', 'viewer', 'administrator')) NOT VALID;
