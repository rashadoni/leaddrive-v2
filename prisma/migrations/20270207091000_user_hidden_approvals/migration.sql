-- «İmza və sorğular» (approvals, docs/module-plans/sign-approvals.md) is a new module, and a
-- person's card lists what is hidden — it cannot hide a module the company did not have yet. So, as
-- with Təchizat (20270127090000_user_hidden_procurement; owner 2026-12-07: «если кому-то я не
-- добавляю — ему не должно показываться»), every card an admin restricted gets it hidden too; the
-- admin ticks it back on the card. Admins and cards nobody restricted are not touched, and no
-- organization has the module until it is given to one.
-- The users table is under FORCE ROW LEVEL SECURITY and a migration runs without app.org_id, so
-- the update goes through snapshot/disable/restore.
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
  SET "hiddenModules" = array_append("hiddenModules", 'approvals')
  WHERE cardinality("hiddenModules") > 0
    AND "role" NOT IN ('admin', 'superadmin')
    AND NOT ('approvals' = ANY("hiddenModules"));

  SELECT COUNT(*)
  INTO remaining_count
  FROM "users"
  WHERE cardinality("hiddenModules") > 0
    AND "role" NOT IN ('admin', 'superadmin')
    AND NOT ('approvals' = ANY("hiddenModules"));

  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'Restricted users with «İmza və sorğular» still shown remain: %', remaining_count;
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
