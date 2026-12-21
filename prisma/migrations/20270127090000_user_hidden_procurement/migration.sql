-- Təchizat (procurement) is given to a person, not to everyone (owner,
-- 2026-12-07: «Təchizat должен быть скрыт для всех; если кому-то я не добавляю —
-- ему не должно показываться»). A person whose card an admin restricted had
-- everything but their own area hidden — and the hidden list cannot hide a
-- module the company did not have yet, so when Təchizat arrived it showed up
-- for all of them (13 of 15 people at Zeytun; nobody there has used it). Every
-- restricted card (a non-empty hiddenModules) of a non-admin gets Təchizat
-- hidden too; the admin ticks it back on the card for whoever buys. A card
-- nobody restricted, and an admin's, is not touched. New cards start without
-- it (NEW_USER_HIDDEN_MODULES in src/lib/user-module-access.ts).
-- `users` is under FORCE ROW LEVEL SECURITY and a migration runs without
-- app.org_id, so the update goes through snapshot/disable/restore.
DO $$
DECLARE
  had_rls boolean;
  had_force_rls boolean;
  remaining_count integer;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity
  INTO had_rls, had_force_rls
  FROM pg_class
  WHERE oid = 'users'::regclass;

  ALTER TABLE "users" DISABLE ROW LEVEL SECURITY;

  UPDATE "users"
  SET "hiddenModules" = array_append("hiddenModules", 'procurement')
  WHERE cardinality("hiddenModules") > 0
    AND "role" NOT IN ('admin', 'superadmin')
    AND NOT ('procurement' = ANY("hiddenModules"));

  SELECT COUNT(*)
  INTO remaining_count
  FROM "users"
  WHERE cardinality("hiddenModules") > 0
    AND "role" NOT IN ('admin', 'superadmin')
    AND NOT ('procurement' = ANY("hiddenModules"));

  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'Restricted users with Təchizat still shown remain: %', remaining_count;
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
