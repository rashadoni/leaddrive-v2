-- «Anbar» and «Mühasibat uçotu» are given to a person, like Təchizat and İstehsal: a
-- card an admin restricted lists what is hidden, and that list cannot hide a module
-- that did not exist when it was written. No organization has either module yet, so
-- nobody's screen changes; the day one is given it, only the people the admin ticks
-- (and the cards nobody restricted) see it. New cards start without them
-- (NEW_USER_HIDDEN_MODULES in src/lib/user-module-access.ts). The shape is the one of
-- 20270210090100_user_hidden_manufacturing: `users` is under FORCE ROW LEVEL
-- SECURITY and a migration runs without app.org_id.
DO $$
DECLARE
  had_rls boolean;
  had_force_rls boolean;
  remaining_count integer;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  SELECT relrowsecurity, relforcerowsecurity
  INTO had_rls, had_force_rls
  FROM pg_class
  WHERE oid = 'users'::regclass;

  ALTER TABLE "users" DISABLE ROW LEVEL SECURITY;

  UPDATE "users"
  SET "hiddenModules" = "hiddenModules"
    || CASE WHEN 'warehouse' = ANY("hiddenModules") THEN '{}'::text[] ELSE ARRAY['warehouse'] END
    || CASE WHEN 'accounting' = ANY("hiddenModules") THEN '{}'::text[] ELSE ARRAY['accounting'] END
  WHERE cardinality("hiddenModules") > 0
    AND "role" NOT IN ('admin', 'superadmin')
    AND NOT ("hiddenModules" @> ARRAY['warehouse', 'accounting']);

  SELECT COUNT(*)
  INTO remaining_count
  FROM "users"
  WHERE cardinality("hiddenModules") > 0
    AND "role" NOT IN ('admin', 'superadmin')
    AND NOT ("hiddenModules" @> ARRAY['warehouse', 'accounting']);

  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'Restricted users with an ERP module still shown remain: %', remaining_count;
  END IF;

  IF had_rls THEN
    ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
  ELSE
    ALTER TABLE "users" DISABLE ROW LEVEL SECURITY;
  END IF;

  IF had_force_rls THEN
    ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
  ELSE
    ALTER TABLE "users" NO FORCE ROW LEVEL SECURITY;
  END IF;
END $$;
