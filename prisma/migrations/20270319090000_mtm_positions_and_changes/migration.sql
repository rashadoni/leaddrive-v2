-- Personnel → «Vəzifələr» and an employee's «Vəzifə və maaş», step 1 of docs/module-plans/hr-pay-and-orders.md (owner
-- 2026-12-23, mock docs/mockups/personnel-pay — «Давай, шаг 1»; src/lib/mtm/positions.ts, employment-changes.ts).
--
--   mtm_positions — the company's positions: name, unit, how many places, the salary (sealed).
--   mtm_position_instructions — job descriptions, a row per version, never rewritten.
--   mtm_employment_changes — what changed in a person's work and from which day, never rewritten: a change is signed,
--     written to the card on its day, or cancelled. Sums and words are sealed.
--   mtm_employee_sign_documents — two more kinds of paper: a change with its order and agreement, a job description.
--
-- Additive: new tables, new nullable columns, a CHECK that admits more than it did. The previous build neither reads nor
-- writes any of it.
CREATE TABLE "mtm_positions" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "departmentId" TEXT,
  "teamId" TEXT,
  "headcount" INTEGER NOT NULL DEFAULT 1,
  "pay" TEXT,
  "archivedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_positions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_positions_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 120),
  CONSTRAINT "mtm_positions_headcount_check" CHECK ("headcount" BETWEEN 0 AND 999),
  -- Sealed or absent, never a readable sum.
  CONSTRAINT "mtm_positions_pay_check" CHECK ("pay" IS NULL OR "pay" !~ '^\s*[{0-9]'),
  CONSTRAINT "mtm_positions_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_positions_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "mtm_departments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "mtm_positions_teamId_fkey"
    FOREIGN KEY ("teamId") REFERENCES "mtm_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "mtm_positions_organizationId_archivedAt_idx" ON "mtm_positions"("organizationId", "archivedAt");
CREATE INDEX "mtm_positions_departmentId_idx" ON "mtm_positions"("departmentId");
CREATE INDEX "mtm_positions_teamId_idx" ON "mtm_positions"("teamId");

CREATE TABLE "mtm_position_instructions" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "positionId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "body" JSONB,
  "fileKey" TEXT,
  "fileName" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_position_instructions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_position_instructions_version_check" CHECK ("version" BETWEEN 1 AND 100000),
  CONSTRAINT "mtm_position_instructions_kind_check" CHECK (
    ("kind" = 'text' AND "body" IS NOT NULL AND "fileKey" IS NULL AND "fileName" IS NULL)
    OR ("kind" = 'file' AND "body" IS NULL AND "fileKey" IS NOT NULL AND "fileName" IS NOT NULL)
  ),
  CONSTRAINT "mtm_position_instructions_fileKey_check" CHECK ("fileKey" IS NULL OR "fileKey" ~ '^[0-9a-f]{32}\.pdf$'),
  CONSTRAINT "mtm_position_instructions_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_position_instructions_positionId_fkey"
    FOREIGN KEY ("positionId") REFERENCES "mtm_positions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_position_instructions_positionId_version_key" ON "mtm_position_instructions"("positionId", "version");
CREATE INDEX "mtm_position_instructions_organizationId_idx" ON "mtm_position_instructions"("organizationId");

CREATE TABLE "mtm_employment_changes" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "effectiveTo" DATE,
  "initiative" TEXT,
  "issuedOn" DATE,
  "orderYear" INTEGER,
  "orderNumber" TEXT,
  -- No foreign key: a key's SET NULL would be an UPDATE, and the row below is not updated.
  "instructionId" TEXT,
  "details" TEXT NOT NULL,
  "paperSignedOn" DATE,
  "signedAt" TIMESTAMP(3),
  "appliedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "cancelledBy" TEXT,
  "cancelReason" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_employment_changes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_employment_changes_kind_check" CHECK ("kind" IN ('start', 'transfer', 'salary', 'acting')),
  -- An order and who proposed it belong to every change but the first salary written down.
  CONSTRAINT "mtm_employment_changes_order_check" CHECK (
    ("kind" = 'start' AND "initiative" IS NULL AND "issuedOn" IS NULL AND "orderYear" IS NULL AND "orderNumber" IS NULL)
    OR ("kind" <> 'start' AND "initiative" IS NOT NULL AND "initiative" IN ('agreed', 'company') AND "issuedOn" IS NOT NULL
      AND "orderYear" IS NOT NULL AND "orderYear" BETWEEN 2000 AND 2200 AND "orderNumber" IS NOT NULL AND length(btrim("orderNumber")) BETWEEN 1 AND 30)
  ),
  CONSTRAINT "mtm_employment_changes_period_check" CHECK (
    ("kind" = 'acting') = ("effectiveTo" IS NOT NULL) AND ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom")
  ),
  -- Nothing comes into force unsigned; the first salary written down has nothing to sign.
  CONSTRAINT "mtm_employment_changes_applied_check" CHECK ("appliedAt" IS NULL OR "signedAt" IS NOT NULL OR "kind" = 'start'),
  CONSTRAINT "mtm_employment_changes_paper_check" CHECK ("paperSignedOn" IS NULL OR "signedAt" IS NOT NULL),
  CONSTRAINT "mtm_employment_changes_details_check" CHECK (length("details") > 0 AND "details" !~ '^\s*[{[]'),
  CONSTRAINT "mtm_employment_changes_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employment_changes_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_employment_changes_organizationId_agentId_effectiveFrom_idx" ON "mtm_employment_changes"("organizationId", "agentId", "effectiveFrom");
CREATE INDEX "mtm_employment_changes_organizationId_appliedAt_effectiveFr_idx" ON "mtm_employment_changes"("organizationId", "appliedAt", "effectiveFrom");
CREATE UNIQUE INDEX "mtm_employment_changes_order_number_key"
  ON "mtm_employment_changes"("organizationId", "orderYear", "orderNumber") WHERE "orderNumber" IS NOT NULL;

ALTER TABLE "mtm_employee_sign_documents"
  ADD COLUMN "changeId" TEXT,
  ADD COLUMN "instructionId" TEXT;
ALTER TABLE "mtm_employee_sign_documents" DROP CONSTRAINT "mtm_employee_sign_documents_source_check";
ALTER TABLE "mtm_employee_sign_documents"
  ADD CONSTRAINT "mtm_employee_sign_documents_source_check" CHECK ("source" IN ('file', 'leave_order', 'template', 'change', 'instruction')),
  ADD CONSTRAINT "mtm_employee_sign_documents_change_check" CHECK (("source" = 'change') = ("changeId" IS NOT NULL)),
  ADD CONSTRAINT "mtm_employee_sign_documents_instruction_check" CHECK ("instructionId" IS NULL OR "source" IN ('change', 'instruction')),
  ADD CONSTRAINT "mtm_employee_sign_documents_changeId_fkey"
    FOREIGN KEY ("changeId") REFERENCES "mtm_employment_changes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "mtm_employee_sign_documents_instructionId_fkey"
    FOREIGN KEY ("instructionId") REFERENCES "mtm_position_instructions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "mtm_employee_sign_documents_changeId_idx" ON "mtm_employee_sign_documents"("changeId");
CREATE INDEX "mtm_employee_sign_documents_instructionId_idx" ON "mtm_employee_sign_documents"("instructionId");

-- History is not rewritten: a change may be signed, written to the card and cancelled, each once; the words of a job
-- description people signed do not change. Rows go only with the person, the position or the company.
CREATE FUNCTION "mtm_employment_change_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['paperSignedOn', 'signedAt', 'appliedAt', 'cancelledAt', 'cancelledBy', 'cancelReason'])
     <> (to_jsonb(OLD) - ARRAY['paperSignedOn', 'signedAt', 'appliedAt', 'cancelledAt', 'cancelledBy', 'cancelReason']) THEN
    RAISE EXCEPTION 'An employment change is not rewritten';
  END IF;
  IF (OLD."signedAt" IS NOT NULL AND NEW."signedAt" IS DISTINCT FROM OLD."signedAt")
     OR (OLD."appliedAt" IS NOT NULL AND NEW."appliedAt" IS DISTINCT FROM OLD."appliedAt")
     OR (OLD."cancelledAt" IS NOT NULL AND NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt") THEN
    RAISE EXCEPTION 'An employment change is signed, applied and cancelled once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "mtm_employment_change_guard" BEFORE UPDATE ON "mtm_employment_changes"
  FOR EACH ROW EXECUTE FUNCTION "mtm_employment_change_guard"();

CREATE FUNCTION "mtm_position_instruction_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A version of a job description is not rewritten';
END $$;
CREATE TRIGGER "mtm_position_instruction_guard" BEFORE UPDATE ON "mtm_position_instructions"
  FOR EACH ROW EXECUTE FUNCTION "mtm_position_instruction_guard"();

ALTER TABLE "mtm_positions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_positions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_positions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_position_instructions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_position_instructions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_position_instructions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_employment_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employment_changes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employment_changes"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
