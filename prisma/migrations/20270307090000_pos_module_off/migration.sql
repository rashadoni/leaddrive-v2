-- «Kassa» (pos) is a module of its own (src/lib/modules.ts). No tenant has been given it, so every
-- tenant that exists today gets an explicit `false`: `hasModule` reads it before the `features` list
-- and the paid add-ons, so nothing written there earlier can open it. A tenant is given the cash desk
-- by the switch on its card, which writes `true` over this. No plan template carries it, so a tenant
-- created later starts without it too. The shape is the one of 20270301090000_erp_modules_off.
DO $$
DECLARE
  remaining_count integer;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  UPDATE "organizations"
  SET "modules" = "modules" || '{"pos": false}'::jsonb
  WHERE jsonb_typeof("modules") = 'object'
    AND "modules" -> 'pos' IS DISTINCT FROM 'false'::jsonb;

  SELECT COUNT(*)
  INTO remaining_count
  FROM "organizations"
  WHERE jsonb_typeof("modules") = 'object'
    AND "modules" -> 'pos' IS DISTINCT FROM 'false'::jsonb;

  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'Tenants with the cash desk not switched off remain: %', remaining_count;
  END IF;
END $$;
