-- «Anbar» (warehouse) and «Mühasibat uçotu» (accounting) are modules of their own
-- (src/lib/modules.ts). No tenant has bought either, so every tenant that exists
-- today gets an explicit `false`: `hasModule` reads it before the `features` list
-- and the paid add-ons, so nothing written there earlier can open them. A tenant is
-- given one by the switch on its card, which writes `true` over this. No plan
-- template carries them, so a tenant created later starts without them too.
-- `organizations` has no row level security; `modules` is NOT NULL, but a row whose
-- value is not an object is left alone — a missing key already reads as off.
DO $$
DECLARE
  remaining_count integer;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  UPDATE "organizations"
  SET "modules" = "modules" || '{"warehouse": false, "accounting": false}'::jsonb
  WHERE jsonb_typeof("modules") = 'object'
    AND ("modules" -> 'warehouse' IS DISTINCT FROM 'false'::jsonb
      OR "modules" -> 'accounting' IS DISTINCT FROM 'false'::jsonb);

  SELECT COUNT(*)
  INTO remaining_count
  FROM "organizations"
  WHERE jsonb_typeof("modules") = 'object'
    AND ("modules" -> 'warehouse' IS DISTINCT FROM 'false'::jsonb
      OR "modules" -> 'accounting' IS DISTINCT FROM 'false'::jsonb);

  IF remaining_count > 0 THEN
    RAISE EXCEPTION 'Tenants with an ERP module not switched off remain: %', remaining_count;
  END IF;
END $$;
