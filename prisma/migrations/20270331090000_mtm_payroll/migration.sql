-- Personnel → «Əmək haqqı»: a month of pay (owner 2026-12-25, step 3 of docs/module-plans/hr-pay-and-orders.md;
-- src/lib/mtm/payroll.ts, payroll-store.ts).
--
--   mtm_payroll_runs — one month, or the advance of a month: when it is paid, who approved it and when.
--   mtm_payroll_slips — one person in it: what was answered about their month, and, once approved, the slip itself. Both
--     sealed. While the month is approved its slips are not rewritten, whoever asks.
--   mtm_payroll_persons — what stands from month to month: the account, the main job, reliefs, alimony, a debt. Sealed.
--
-- Additive: three new tables. The previous build neither reads nor writes them.
CREATE TABLE "mtm_payroll_runs" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "month" DATE NOT NULL,
  "kind" TEXT NOT NULL,
  "paidOn" DATE NOT NULL,
  "approvedAt" TIMESTAMP(3),
  "approvedBy" TEXT,
  -- Why an approved month was opened again, the last time.
  "reopenReason" TEXT,
  -- The draft payment orders made of it in «Maliyyə».
  "paymentOrderIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_payroll_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_payroll_runs_kind_check" CHECK ("kind" IN ('month', 'advance')),
  CONSTRAINT "mtm_payroll_runs_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
  CONSTRAINT "mtm_payroll_runs_approved_check" CHECK (("approvedAt" IS NULL) = ("approvedBy" IS NULL)),
  CONSTRAINT "mtm_payroll_runs_reason_check" CHECK ("reopenReason" IS NULL OR length(btrim("reopenReason")) BETWEEN 1 AND 300),
  CONSTRAINT "mtm_payroll_runs_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_payroll_runs_organizationId_id_key" ON "mtm_payroll_runs"("organizationId", "id");
-- One month is paid once, and has one advance.
CREATE UNIQUE INDEX "mtm_payroll_runs_organizationId_month_kind_key" ON "mtm_payroll_runs"("organizationId", "month", "kind");

CREATE TABLE "mtm_payroll_slips" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "answers" TEXT,
  "slip" TEXT,
  "updatedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_payroll_slips_pkey" PRIMARY KEY ("id"),
  -- Sealed, never readable sums.
  CONSTRAINT "mtm_payroll_slips_sealed_check" CHECK (
    ("answers" IS NULL OR (length("answers") > 0 AND "answers" !~ '^\s*[{[]')) AND ("slip" IS NULL OR (length("slip") > 0 AND "slip" !~ '^\s*[{[]'))),
  CONSTRAINT "mtm_payroll_slips_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_payroll_slips_organizationId_runId_fkey"
    FOREIGN KEY ("organizationId", "runId") REFERENCES "mtm_payroll_runs"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_payroll_slips_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_payroll_slips_organizationId_runId_agentId_key" ON "mtm_payroll_slips"("organizationId", "runId", "agentId");
CREATE INDEX "mtm_payroll_slips_organizationId_agentId_idx" ON "mtm_payroll_slips"("organizationId", "agentId");

CREATE TABLE "mtm_payroll_persons" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "updatedBy" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_payroll_persons_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_payroll_persons_details_check" CHECK (length("details") > 0 AND "details" !~ '^\s*[{[]'),
  CONSTRAINT "mtm_payroll_persons_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_payroll_persons_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_payroll_persons_organizationId_agentId_key" ON "mtm_payroll_persons"("organizationId", "agentId");

-- What was approved stays as it was approved: to change it, the month is opened again, and that is written down. The whole
-- client leaving takes the rows along: a cascade comes from inside another trigger.
CREATE FUNCTION "mtm_payroll_slip_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE run_id TEXT := CASE WHEN TG_OP = 'INSERT' THEN NEW."runId" ELSE OLD."runId" END;
        org_id TEXT := CASE WHEN TG_OP = 'INSERT' THEN NEW."organizationId" ELSE OLD."organizationId" END;
BEGIN
  IF pg_trigger_depth() < 2 AND EXISTS (SELECT 1 FROM "mtm_payroll_runs" WHERE "organizationId" = org_id AND "id" = run_id AND "approvedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'The slips of an approved month are not rewritten';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "mtm_payroll_slip_guard" BEFORE INSERT OR UPDATE OR DELETE ON "mtm_payroll_slips"
  FOR EACH ROW EXECUTE FUNCTION "mtm_payroll_slip_guard"();

ALTER TABLE "mtm_payroll_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_payroll_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_payroll_runs"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_payroll_slips" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_payroll_slips" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_payroll_slips"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_payroll_persons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_payroll_persons" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_payroll_persons"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
