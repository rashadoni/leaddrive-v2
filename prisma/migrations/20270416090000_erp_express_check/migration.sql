-- «Экспресс-проверка ведения учёта» (ERP card 048; rules D-7.12–D-7.15): what was asked of a month, when and by whom, and what was found. The checks read the
-- books and change nothing in them; a run is a picture of its moment, so old ones may go.

CREATE TABLE "erp_express_runs" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "night" BOOLEAN NOT NULL DEFAULT false,
    "skipped" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "results" JSONB NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_express_runs_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_express_runs_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "erp_express_runs_results_check" CHECK (jsonb_typeof("results") = 'array'),
    CONSTRAINT "erp_express_runs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_express_runs_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_express_runs_month_idx" ON "erp_express_runs"("organizationId", "legalEntityId", "month", "createdAt" DESC);
ALTER TABLE "erp_express_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_express_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_express_runs"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- «Список возможных проверок» as the company ticked it, and whether the check runs by itself at night. No row — every check, by the button alone. The night asks
-- every company at once whether it wants it, so both tables open to the bypass of the schedule.
CREATE TABLE "erp_express_settings" (
    "organizationId" TEXT NOT NULL,
    "skipped" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "nightly" BOOLEAN NOT NULL DEFAULT false,
    "nightlySince" TIMESTAMP(3),
    "updatedById" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_express_settings_pkey" PRIMARY KEY ("organizationId"),
    CONSTRAINT "erp_express_settings_since_check" CHECK (NOT "nightly" OR "nightlySince" IS NOT NULL),
    CONSTRAINT "erp_express_settings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_express_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_express_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_express_settings"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
