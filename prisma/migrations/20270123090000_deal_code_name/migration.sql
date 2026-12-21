-- A deal's code and a name assembled by the organisation's own rule (owner 2026-12-05, after
-- the Dynamics 365 onboarding recording, where «Наименование» and «Код» stand locked on the
-- deal form beside «Дополнительное описание»; mock «Код и название сделки» — «Да, делай»).
-- The rule lives in organizations.settings.dealNaming; src/lib/deals/deal-naming.ts.
--
-- deals.code: issued once, never changed. Unique within the organisation; NULL — no code
-- (codes are off, or the deal was made before they were turned on and not yet given one).
ALTER TABLE "deals" ADD COLUMN "code" TEXT;
ALTER TABLE "deals" ADD COLUMN "nameNote" TEXT;
CREATE UNIQUE INDEX "deals_organizationId_code_key" ON "deals"("organizationId", "code");

-- The organisation's counter: the next code is this plus one. Taken by one UPDATE … RETURNING,
-- so two deals made at once never get the same number.
ALTER TABLE "organizations" ADD COLUMN "dealCodeLast" INTEGER NOT NULL DEFAULT 0;
