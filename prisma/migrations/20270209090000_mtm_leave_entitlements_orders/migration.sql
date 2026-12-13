-- Annual leave counted by the employee's own work year, and leave orders (Personnel → Leave).
-- New tables only: nothing is read from or written to the former yearly norms.
SET lock_timeout = '3s';

CREATE TABLE "mtm_leave_entitlements" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "requestId" TEXT NOT NULL,
  "baseDays" DECIMAL(5,1),
  "extraDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
  "openingWorkYearStart" DATE,
  "openingUsedDays" DECIMAL(5,1),
  "openingCarryDays" DECIMAL(6,1),
  "reason" VARCHAR(1000) NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_leave_entitlements_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_entitlements_organizationId_agentId_fkey" FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_entitlements_organizationId_createdBy_fkey" FOREIGN KEY ("organizationId", "createdBy") REFERENCES "users"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_entitlements_version_check" CHECK ("version" > 0),
  CONSTRAINT "mtm_leave_entitlements_days_check" CHECK (
    ("baseDays" IS NULL OR "baseDays" BETWEEN 0 AND 366) AND "extraDays" BETWEEN 0 AND 366
    AND ("openingUsedDays" IS NULL OR "openingUsedDays" BETWEEN 0 AND 366)
    AND ("openingCarryDays" IS NULL OR "openingCarryDays" BETWEEN -366 AND 3660)),
  -- An opening is the work year, what was used in it and what came from before: all three or none.
  CONSTRAINT "mtm_leave_entitlements_opening_check" CHECK (
    num_nonnulls("openingWorkYearStart", "openingUsedDays", "openingCarryDays") IN (0, 3)),
  CONSTRAINT "mtm_leave_entitlements_reason_check" CHECK (length(btrim("reason")) >= 3)
);
CREATE UNIQUE INDEX "mtm_leave_entitlements_organizationId_requestId_key" ON "mtm_leave_entitlements"("organizationId", "requestId");
CREATE UNIQUE INDEX "mtm_leave_entitlements_organizationId_agentId_version_key" ON "mtm_leave_entitlements"("organizationId", "agentId", "version");

CREATE TABLE "mtm_leave_orders" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "leaveRequestId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "number" VARCHAR(32) NOT NULL,
  "issuedOn" DATE NOT NULL,
  "startDate" DATE NOT NULL,
  "endDate" DATE NOT NULL,
  "returnDate" DATE NOT NULL,
  "days" DECIMAL(5,1) NOT NULL,
  "workYearStart" DATE NOT NULL,
  "workYearEnd" DATE NOT NULL,
  "snapshot" JSONB NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedAt" TIMESTAMP(3),
  "voidedBy" TEXT,
  "voidReason" VARCHAR(1000),
  CONSTRAINT "mtm_leave_orders_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_orders_organizationId_agentId_fkey" FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_orders_organizationId_leaveRequestId_fkey" FOREIGN KEY ("organizationId", "leaveRequestId") REFERENCES "mtm_hrm_requests"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_orders_organizationId_createdBy_fkey" FOREIGN KEY ("organizationId", "createdBy") REFERENCES "users"("organizationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "mtm_leave_orders_dates_check" CHECK ("endDate" >= "startDate" AND "returnDate" > "endDate" AND "workYearEnd" > "workYearStart"),
  CONSTRAINT "mtm_leave_orders_number_check" CHECK (length(btrim("number")) >= 1 AND "days" >= 0 AND jsonb_typeof("snapshot") = 'object'),
  CONSTRAINT "mtm_leave_orders_void_check" CHECK (
    num_nonnulls("voidedAt", "voidedBy", "voidReason") IN (0, 3) AND ("voidReason" IS NULL OR length(btrim("voidReason")) >= 3))
);
CREATE UNIQUE INDEX "mtm_leave_orders_organizationId_year_number_key" ON "mtm_leave_orders"("organizationId", "year", "number");
CREATE UNIQUE INDEX "mtm_leave_orders_live_request_uniq" ON "mtm_leave_orders"("organizationId", "leaveRequestId") WHERE "voidedAt" IS NULL;
CREATE INDEX "mtm_leave_orders_organizationId_leaveRequestId_idx" ON "mtm_leave_orders"("organizationId", "leaveRequestId");
CREATE INDEX "mtm_leave_orders_organizationId_createdAt_idx" ON "mtm_leave_orders"("organizationId", "createdAt");

ALTER TABLE "mtm_leave_entitlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_leave_entitlements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "mtm_leave_entitlements"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_leave_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_leave_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "mtm_leave_orders"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

-- A norm is never rewritten, an order only voided once; both leave with their organization.
CREATE FUNCTION "mtm_leave_history_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = OLD."organizationId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'MTM_LEAVE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'mtm_leave_orders' THEN
    IF OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL
      AND (to_jsonb(NEW) - 'voidedAt' - 'voidedBy' - 'voidReason') = (to_jsonb(OLD) - 'voidedAt' - 'voidedBy' - 'voidReason') THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'MTM_LEAVE_IMMUTABLE' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER "mtm_leave_entitlements_guard" BEFORE UPDATE OR DELETE ON "mtm_leave_entitlements" FOR EACH ROW EXECUTE FUNCTION "mtm_leave_history_guard"();
CREATE TRIGGER "mtm_leave_orders_guard" BEFORE UPDATE OR DELETE ON "mtm_leave_orders" FOR EACH ROW EXECUTE FUNCTION "mtm_leave_history_guard"();
