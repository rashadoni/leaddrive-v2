-- «Name Surname» for every client (owner, 2026-12-21). The stored line was
-- composed «Surname Name Patronymic»; only a line that is exactly that is
-- turned round, so a name somebody wrote by hand stays as written.
DO $$
DECLARE
  had_rls boolean;
  had_force_rls boolean;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO had_rls, had_force_rls
  FROM pg_class WHERE oid = 'mtm_contacts'::regclass;

  ALTER TABLE "mtm_contacts" DISABLE ROW LEVEL SECURITY;

  UPDATE "mtm_contacts"
  SET "displayName" = concat_ws(' ', btrim("firstName"), btrim("lastName"), NULLIF(btrim("middleName"), '')),
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE btrim("firstName") <> '' AND btrim("lastName") NOT IN ('', '—')
    AND btrim("firstName") <> btrim("lastName")
    AND regexp_replace(btrim("displayName"), '\s+', ' ', 'g')
      = regexp_replace(concat_ws(' ', btrim("lastName"), btrim("firstName"), NULLIF(btrim("middleName"), '')), '\s+', ' ', 'g');

  IF had_rls THEN ALTER TABLE "mtm_contacts" ENABLE ROW LEVEL SECURITY; END IF;
  IF had_force_rls THEN ALTER TABLE "mtm_contacts" FORCE ROW LEVEL SECURITY; END IF;
END $$;
