-- «Сохранить настройки…» of the accountant's reports (ERP card 028, rule D-7.9): what a report was formed with, kept under
-- a name — the grouping, the choice, the figures and the account. The period is not kept: it is of the day the report is
-- asked. No book is written here.
--
-- No Prisma relation to "organizations": the foreign key lives here, so the generated client does not grow.
SET LOCAL lock_timeout = '10s';

CREATE TABLE "erp_report_settings" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "report" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_report_settings_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_report_settings_report_check" CHECK ("report" IN ('balance', 'account', 'card', 'analysis', 'subkonto')),
    CONSTRAINT "erp_report_settings_name_check" CHECK ("name" = btrim("name") AND length("name") BETWEEN 1 AND 80),
    CONSTRAINT "erp_report_settings_settings_check" CHECK (jsonb_typeof("settings") = 'object')
);
-- Saved again under the same name, a person's report takes the place of the one before.
CREATE UNIQUE INDEX "erp_report_settings_organizationId_report_authorId_name_key" ON "erp_report_settings"("organizationId", "report", "authorId", "name");
ALTER TABLE "erp_report_settings" ADD CONSTRAINT "erp_report_settings_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "erp_report_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_report_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_report_settings"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
