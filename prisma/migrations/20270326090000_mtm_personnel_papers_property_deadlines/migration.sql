-- Personnel, step 4 of docs/module-plans/hr-pay-and-orders.md (owner 2026-12-24 — «Давай, шаг 4»): the labour contract and
-- three more orders, certificates people ask for, what is issued to them, and the days HR must not miss.
--
--   mtm_employee_sign_documents — five more ready papers: the labour contract, a bonus, thanks, a reprimand and the act of
--     issued things. What a contract, a bonus and a reprimand say is about money and the person, so it is kept sealed
--     (`sealedFields`) in place of `fields`. `settledAt` — a contract both have signed was written to the personal file.
--   mtm_certificates — a certificate asked for in «Kabinetim» or Time, or made by HR: work or salary. Asked, then issued
--     with its number, declined, or withdrawn by the person; an issued one is not rewritten.
--   mtm_employee_property — a laptop, a phone, a uniform: issued to somebody on a day and returned on a day.
--   mtm_personnel_deadlines — an end of a trial, of a fixed-term contract, of an identity document: when HR was told and
--     who said it is dealt with. The day itself is read from the personal file, never kept here first.
--
-- Additive: new tables, new nullable columns, CHECKs that admit more than they did.
ALTER TABLE "mtm_employee_sign_documents" ADD COLUMN "sealedFields" TEXT, ADD COLUMN "settledAt" TIMESTAMP(3);
ALTER TABLE "mtm_employee_sign_documents"
  DROP CONSTRAINT "mtm_employee_sign_documents_templateKey_check",
  DROP CONSTRAINT "mtm_employee_sign_documents_fields_check",
  DROP CONSTRAINT "mtm_employee_sign_documents_number_check";
ALTER TABLE "mtm_employee_sign_documents"
  ADD CONSTRAINT "mtm_employee_sign_documents_templateKey_check"
    CHECK ("templateKey" IS NULL OR "templateKey" IN ('hire', 'trip', 'acquaintance', 'contract', 'bonus', 'thanks', 'reprimand', 'property')),
  ADD CONSTRAINT "mtm_employee_sign_documents_fields_check"
    CHECK (("fields" IS NULL AND "sealedFields" IS NULL) = ("templateKey" IS NULL) AND ("fields" IS NULL OR "sealedFields" IS NULL)),
  -- Sealed, never readable words; and never left open for the papers that must be sealed.
  ADD CONSTRAINT "mtm_employee_sign_documents_sealed_check"
    CHECK (("sealedFields" IS NULL OR (length("sealedFields") > 0 AND "sealedFields" !~ '^\s*[{[]'))
      AND ("templateKey" IS NULL OR "templateKey" NOT IN ('contract', 'bonus', 'reprimand') OR "sealedFields" IS NOT NULL)),
  ADD CONSTRAINT "mtm_employee_sign_documents_settled_check" CHECK ("settledAt" IS NULL OR ("templateKey" IS NOT NULL AND "templateKey" = 'contract')),
  ADD CONSTRAINT "mtm_employee_sign_documents_number_check" CHECK (
    ("orderNumber" IS NULL) = ("orderYear" IS NULL)
    -- `IS NOT NULL` is written out: `NULL IN (…)` is unknown, and a CHECK lets unknown through.
    AND ("orderNumber" IS NULL OR ("templateKey" IS NOT NULL AND "templateKey" IN ('hire', 'trip', 'contract', 'bonus', 'thanks', 'reprimand')
      -- A contract written again for somebody hired long ago keeps the day it was signed.
      AND length(btrim("orderNumber")) BETWEEN 1 AND 30 AND "orderYear" BETWEEN 1950 AND 2200))
  );

CREATE TABLE "mtm_certificates" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  -- Where it is to be shown: a bank, an embassy; empty — «where asked».
  "addressee" TEXT NOT NULL DEFAULT '',
  -- A word from the person who asks.
  "note" TEXT,
  "asked" BOOLEAN NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "issuedAt" TIMESTAMP(3),
  "issuedBy" TEXT,
  "issuedOn" DATE,
  "orderYear" INTEGER,
  "number" TEXT,
  -- `file` — signed and stamped by the pictures the company keeps, taken by the person themselves; `paper` — printed.
  "delivery" TEXT,
  -- What the certificate says, frozen and sealed.
  "details" TEXT,
  "declinedAt" TIMESTAMP(3),
  "declinedBy" TEXT,
  "declineReason" TEXT,
  "withdrawnAt" TIMESTAMP(3),
  CONSTRAINT "mtm_certificates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_certificates_kind_check" CHECK ("kind" IN ('work', 'pay')),
  CONSTRAINT "mtm_certificates_addressee_check" CHECK (length("addressee") <= 150),
  CONSTRAINT "mtm_certificates_note_check" CHECK ("note" IS NULL OR length("note") BETWEEN 1 AND 300),
  CONSTRAINT "mtm_certificates_issued_check" CHECK (
    CASE WHEN "issuedAt" IS NULL
      THEN "issuedBy" IS NULL AND "issuedOn" IS NULL AND "orderYear" IS NULL AND "number" IS NULL AND "delivery" IS NULL AND "details" IS NULL
      ELSE "issuedBy" IS NOT NULL AND "issuedOn" IS NOT NULL AND "orderYear" IS NOT NULL AND "number" IS NOT NULL AND "delivery" IS NOT NULL AND "details" IS NOT NULL
    END),
  CONSTRAINT "mtm_certificates_number_check" CHECK ("number" IS NULL OR (length(btrim("number")) BETWEEN 1 AND 30 AND "orderYear" BETWEEN 2000 AND 2200)),
  CONSTRAINT "mtm_certificates_delivery_check" CHECK ("delivery" IS NULL OR "delivery" IN ('file', 'paper')),
  CONSTRAINT "mtm_certificates_details_check" CHECK ("details" IS NULL OR (length("details") > 0 AND "details" !~ '^\s*[{[]')),
  CONSTRAINT "mtm_certificates_declined_check" CHECK (("declinedAt" IS NULL) = ("declineReason" IS NULL) AND ("declinedAt" IS NULL) = ("declinedBy" IS NULL) AND ("declineReason" IS NULL OR length(btrim("declineReason")) BETWEEN 1 AND 300)),
  -- One end at most; only what a person asked for may be declined or withdrawn.
  CONSTRAINT "mtm_certificates_end_check" CHECK (
    (("issuedAt" IS NOT NULL)::int + ("declinedAt" IS NOT NULL)::int + ("withdrawnAt" IS NOT NULL)::int) <= 1
    AND ("asked" OR "issuedAt" IS NOT NULL)),
  CONSTRAINT "mtm_certificates_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_certificates_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_certificates_organizationId_agentId_createdAt_idx" ON "mtm_certificates"("organizationId", "agentId", "createdAt");
CREATE INDEX "mtm_certificates_organizationId_createdAt_idx" ON "mtm_certificates"("organizationId", "createdAt");
CREATE UNIQUE INDEX "mtm_certificates_number_key" ON "mtm_certificates"("organizationId", "orderYear", "number") WHERE "number" IS NOT NULL;
-- The same certificate is not asked for twice while the first is waiting.
CREATE UNIQUE INDEX "mtm_certificates_open_key" ON "mtm_certificates"("organizationId", "agentId", "kind") WHERE "issuedAt" IS NULL AND "declinedAt" IS NULL AND "withdrawnAt" IS NULL;

CREATE FUNCTION "mtm_certificate_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."issuedAt" IS NOT NULL OR OLD."declinedAt" IS NOT NULL OR OLD."withdrawnAt" IS NOT NULL THEN
    RAISE EXCEPTION 'A certificate that is issued, declined or withdrawn is not rewritten';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "mtm_certificate_guard" BEFORE UPDATE ON "mtm_certificates"
  FOR EACH ROW EXECUTE FUNCTION "mtm_certificate_guard"();

CREATE TABLE "mtm_employee_property" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  -- The inventory or serial number, when it has one.
  "number" TEXT,
  "note" TEXT,
  "issuedOn" DATE NOT NULL,
  "issuedBy" TEXT NOT NULL,
  "returnedOn" DATE,
  "returnedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_employee_property_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_employee_property_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 100),
  CONSTRAINT "mtm_employee_property_number_check" CHECK ("number" IS NULL OR length(btrim("number")) BETWEEN 1 AND 60),
  CONSTRAINT "mtm_employee_property_note_check" CHECK ("note" IS NULL OR length(btrim("note")) BETWEEN 1 AND 200),
  CONSTRAINT "mtm_employee_property_returned_check" CHECK (("returnedOn" IS NULL) = ("returnedBy" IS NULL) AND ("returnedOn" IS NULL OR "returnedOn" >= "issuedOn")),
  CONSTRAINT "mtm_employee_property_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employee_property_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_employee_property_organizationId_agentId_issuedOn_idx" ON "mtm_employee_property"("organizationId", "agentId", "issuedOn");
CREATE INDEX "mtm_employee_property_organizationId_returnedOn_idx" ON "mtm_employee_property"("organizationId", "returnedOn");
-- One numbered thing is with one person at a time.
CREATE UNIQUE INDEX "mtm_employee_property_held_number_key" ON "mtm_employee_property"("organizationId", lower(btrim("number"))) WHERE "number" IS NOT NULL AND "returnedOn" IS NULL;

CREATE TABLE "mtm_personnel_deadlines" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "dueOn" DATE NOT NULL,
  -- HR were told a month before, and again a week before.
  "toldAt" TIMESTAMP(3),
  "toldAgainAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "closedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_personnel_deadlines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_personnel_deadlines_kind_check" CHECK ("kind" IN ('probation', 'contract', 'document')),
  CONSTRAINT "mtm_personnel_deadlines_closed_check" CHECK (("closedAt" IS NULL) = ("closedBy" IS NULL)),
  CONSTRAINT "mtm_personnel_deadlines_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_personnel_deadlines_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_personnel_deadlines_organizationId_agentId_kind_dueOn_key" ON "mtm_personnel_deadlines"("organizationId", "agentId", "kind", "dueOn");

ALTER TABLE "mtm_certificates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_certificates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_certificates"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_employee_property" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employee_property" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employee_property"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_personnel_deadlines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_personnel_deadlines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_personnel_deadlines"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
