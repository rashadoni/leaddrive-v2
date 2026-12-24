-- Personnel → an employee's «İşdən çıxma», step 2 of docs/module-plans/hr-pay-and-orders.md (owner 2026-12-24, mock
-- docs/mockups/personnel-pay — «Давай, шаг 2»; src/lib/mtm/employment-exits.ts).
--
--   mtm_employment_exits — a person's leaving: why (a code), the last working day, the order's number, the words of the
--     order (sealed) and the list of what is handed over. Not rewritten: it is signed, comes into force after the last
--     day, or is cancelled before it; only the marks of the handover list change.
--   mtm_employee_sign_documents — one more kind of paper: the order of leaving.
--
-- Additive: a new table, a new nullable column, a CHECK that admits more than it did. The previous build neither reads nor
-- writes any of it.
CREATE TABLE "mtm_employment_exits" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "lastDay" DATE NOT NULL,
  "noticeOn" DATE,
  "issuedOn" DATE NOT NULL,
  "orderYear" INTEGER NOT NULL,
  "orderNumber" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "handover" JSONB NOT NULL DEFAULT '[]',
  "paperSignedOn" DATE,
  "signedAt" TIMESTAMP(3),
  "appliedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "cancelledBy" TEXT,
  "cancelReason" TEXT,
  -- Who wrote it: the end of the employment is recorded in their name when the day comes.
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_employment_exits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_employment_exits_reason_check" CHECK ("reason" IN ('own', 'agreed', 'term', 'probation', 'cut', 'breach', 'other')),
  CONSTRAINT "mtm_employment_exits_notice_check" CHECK (("reason" IN ('own', 'cut')) = ("noticeOn" IS NOT NULL) AND ("noticeOn" IS NULL OR "noticeOn" <= "lastDay")),
  CONSTRAINT "mtm_employment_exits_number_check" CHECK (length(btrim("orderNumber")) BETWEEN 1 AND 30),
  CONSTRAINT "mtm_employment_exits_year_check" CHECK ("orderYear" BETWEEN 2000 AND 2200),
  -- Sealed, never readable words.
  CONSTRAINT "mtm_employment_exits_details_check" CHECK (length("details") > 0 AND "details" !~ '^\s*[{[]'),
  CONSTRAINT "mtm_employment_exits_handover_check" CHECK (jsonb_typeof("handover") = 'array'),
  CONSTRAINT "mtm_employment_exits_paper_check" CHECK ("paperSignedOn" IS NULL OR "signedAt" IS NOT NULL),
  -- Who has left is not kept by a cancellation: that is a return to work, written in the employment history.
  CONSTRAINT "mtm_employment_exits_cancelled_check" CHECK ("appliedAt" IS NULL OR "cancelledAt" IS NULL),
  CONSTRAINT "mtm_employment_exits_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employment_exits_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_employment_exits_organizationId_agentId_createdAt_idx" ON "mtm_employment_exits"("organizationId", "agentId", "createdAt");
CREATE INDEX "mtm_employment_exits_organizationId_appliedAt_lastDay_idx" ON "mtm_employment_exits"("organizationId", "appliedAt", "lastDay");
CREATE UNIQUE INDEX "mtm_employment_exits_order_number_key" ON "mtm_employment_exits"("organizationId", "orderYear", "orderNumber");
-- One leaving ahead at a time; a person who came back may leave again.
CREATE UNIQUE INDEX "mtm_employment_exits_ahead_key" ON "mtm_employment_exits"("organizationId", "agentId") WHERE "appliedAt" IS NULL AND "cancelledAt" IS NULL;

ALTER TABLE "mtm_employee_sign_documents" ADD COLUMN "exitId" TEXT;
ALTER TABLE "mtm_employee_sign_documents" DROP CONSTRAINT "mtm_employee_sign_documents_source_check";
ALTER TABLE "mtm_employee_sign_documents"
  ADD CONSTRAINT "mtm_employee_sign_documents_source_check" CHECK ("source" IN ('file', 'leave_order', 'template', 'change', 'instruction', 'exit')),
  ADD CONSTRAINT "mtm_employee_sign_documents_exit_check" CHECK (("source" = 'exit') = ("exitId" IS NOT NULL)),
  ADD CONSTRAINT "mtm_employee_sign_documents_exitId_fkey"
    FOREIGN KEY ("exitId") REFERENCES "mtm_employment_exits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "mtm_employee_sign_documents_exitId_idx" ON "mtm_employee_sign_documents"("exitId");

CREATE FUNCTION "mtm_employment_exit_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['handover', 'paperSignedOn', 'signedAt', 'appliedAt', 'cancelledAt', 'cancelledBy', 'cancelReason'])
     <> (to_jsonb(OLD) - ARRAY['handover', 'paperSignedOn', 'signedAt', 'appliedAt', 'cancelledAt', 'cancelledBy', 'cancelReason']) THEN
    RAISE EXCEPTION 'An order of leaving is not rewritten';
  END IF;
  IF (OLD."signedAt" IS NOT NULL AND NEW."signedAt" IS DISTINCT FROM OLD."signedAt")
     OR (OLD."appliedAt" IS NOT NULL AND NEW."appliedAt" IS DISTINCT FROM OLD."appliedAt")
     OR (OLD."cancelledAt" IS NOT NULL AND NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt") THEN
    RAISE EXCEPTION 'An order of leaving is signed, applied and cancelled once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "mtm_employment_exit_guard" BEFORE UPDATE ON "mtm_employment_exits"
  FOR EACH ROW EXECUTE FUNCTION "mtm_employment_exit_guard"();

ALTER TABLE "mtm_employment_exits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employment_exits" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employment_exits"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
