-- The contact a lead became (owner 2026-12-24, mock-up «Карточки контакта и лида» — «Давай, строй»). When a lead was
-- converted, its calls, messages, tasks and notes stayed with the lead, and the contact's card began from nothing.
-- The link is a column, so the contact's history can read what was written while the person was a lead.
ALTER TABLE "leads" ADD COLUMN "contactId" TEXT;

-- Leads converted before today: the conversion's own journal row names the contact. Row security hides every tenant
-- row from a migration, so it is lifted for this one statement and put back as it was.
DO $$
DECLARE
  leads_rls boolean; leads_force boolean;
  audit_rls boolean; audit_force boolean;
  contacts_rls boolean; contacts_force boolean;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO leads_rls, leads_force FROM pg_class WHERE oid = 'leads'::regclass;
  SELECT relrowsecurity, relforcerowsecurity INTO audit_rls, audit_force FROM pg_class WHERE oid = 'audit_logs'::regclass;
  SELECT relrowsecurity, relforcerowsecurity INTO contacts_rls, contacts_force FROM pg_class WHERE oid = 'contacts'::regclass;
  ALTER TABLE "leads" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "audit_logs" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "contacts" DISABLE ROW LEVEL SECURITY;

  UPDATE "leads" AS l
  SET "contactId" = named."contactId"
  FROM (
    SELECT DISTINCT ON (a."organizationId", a."entityId")
      a."organizationId", a."entityId", a."newValue" ->> 'contactId' AS "contactId"
    FROM "audit_logs" AS a
    WHERE a."entityType" = 'lead' AND a."action" = 'convert' AND a."newValue" ->> 'contactId' IS NOT NULL
    ORDER BY a."organizationId", a."entityId", a."createdAt" DESC
  ) AS named
  WHERE l."id" = named."entityId" AND l."organizationId" = named."organizationId"
    AND EXISTS (SELECT 1 FROM "contacts" AS c WHERE c."id" = named."contactId" AND c."organizationId" = l."organizationId");

  IF leads_rls THEN ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY; END IF;
  IF leads_force THEN ALTER TABLE "leads" FORCE ROW LEVEL SECURITY; END IF;
  IF audit_rls THEN ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY; END IF;
  IF audit_force THEN ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY; END IF;
  IF contacts_rls THEN ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY; END IF;
  IF contacts_force THEN ALTER TABLE "contacts" FORCE ROW LEVEL SECURITY; END IF;
END $$;

ALTER TABLE "leads" ADD CONSTRAINT "leads_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "leads_organizationId_contactId_idx" ON "leads"("organizationId", "contactId");
