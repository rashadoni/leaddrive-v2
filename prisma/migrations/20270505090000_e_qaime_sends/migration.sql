-- «E-qaimə göndər» (owner 2026-12-29, docs/mockups/e-qaime-send — «Давай»): which e-qaimə an invoice of the CRM became on
-- the tax portal, and the tax code of a good or a service a person has named once (src/lib/finance/e-qaime-send). New, empty
-- tables: nothing to backfill. Off for every organization until the superadmin switches `e_qaime_send` on.

SET lock_timeout = '3s';

CREATE TABLE "e_qaime_sends" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "ownVoen" TEXT NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ready',
    "serialNumber" TEXT,
    "portalId" TEXT,
    "refusal" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "loadedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "e_qaime_sends_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e_qaime_sends_state_check" CHECK ("state" IN ('ready', 'loading', 'loaded', 'sent', 'refused', 'dropped')),
    CONSTRAINT "e_qaime_sends_serial_check" CHECK ("state" NOT IN ('loading', 'loaded', 'sent') OR "serialNumber" IS NOT NULL),
    CONSTRAINT "e_qaime_sends_draft_check" CHECK ("state" <> 'loaded' OR "portalId" IS NOT NULL),
    CONSTRAINT "e_qaime_sends_closed_check" CHECK ("state" NOT IN ('refused', 'dropped') OR "closedAt" IS NOT NULL)
);

CREATE TABLE "e_qaime_codes" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "codeName" TEXT,
    "setBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "e_qaime_codes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e_qaime_codes_code_check" CHECK ("code" ~ '^[0-9]{10}$')
);

-- One invoice, one living e-qaimə: two presses at once cannot make two drafts on the portal.
CREATE UNIQUE INDEX "e_qaime_sends_one_alive" ON "e_qaime_sends"("organizationId", "invoiceId") WHERE "closedAt" IS NULL;
CREATE INDEX "e_qaime_sends_organizationId_invoiceId_idx" ON "e_qaime_sends"("organizationId", "invoiceId");
CREATE UNIQUE INDEX "e_qaime_sends_organizationId_serialNumber_key" ON "e_qaime_sends"("organizationId", "serialNumber");
CREATE UNIQUE INDEX "e_qaime_codes_organizationId_nameKey_key" ON "e_qaime_codes"("organizationId", "nameKey");

ALTER TABLE "e_qaime_sends" ADD CONSTRAINT "e_qaime_sends_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e_qaime_sends" ADD CONSTRAINT "e_qaime_sends_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "e_qaime_codes" ADD CONSTRAINT "e_qaime_codes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "e_qaime_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "e_qaime_sends" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "e_qaime_sends"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "e_qaime_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "e_qaime_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "e_qaime_codes"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
