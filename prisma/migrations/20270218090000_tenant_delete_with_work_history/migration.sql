-- A client can be deleted together with its history of worked time, when the
-- platform administrator says so.
--
-- Prod, 2026-12-14, owner's screenshot of «Delete Permanently» on a fictional
-- test client: «Tenant has Workforce history or configuration that must be
-- retained». Asked whether such a client may go together with that history, the
-- owner answered «Да, разрешить». Until then nobody could delete it, whatever
-- they confirmed.
--
-- The guards stay what they are. Each of them gets one exemption, and all three
-- of its conditions are needed at once:
--   * the transaction declared it (`app.work_history_purge`), which only
--     hardDeleteTenant does, and only after the administrator's own tick;
--   * the DELETE came from inside another trigger, a foreign-key cascade, not
--     from a statement of its own;
--   * the organization is already gone.
-- So a worked day of a living client cannot be deleted, with or without the
-- declaration, and a client deleted without the tick is refused as before.
SET LOCAL lock_timeout = '10s';

CREATE OR REPLACE FUNCTION work_history_goes_with_tenant(p_organization_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  IF COALESCE(current_setting('app.work_history_purge', true), '') <> 'on' OR pg_trigger_depth() < 2 THEN
    RETURN FALSE;
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = p_organization_id);
END;
$$;

-- The exemption is put in front of each guard's own body, read from the
-- database, instead of repeating thirty-three bodies here: a copy that drifted
-- from what is running would silently change a guard.
DO $migration$
DECLARE
  guard TEXT;
  body TEXT;
  patched TEXT;
  exemption TEXT;
  guards TEXT[] := ARRAY[
    'mtm_attendance_request_submission_immutable',
    'workforce_guard_attendance_device_attestation_challenge',
    'workforce_guard_attendance_device_challenge',
    'workforce_guard_attendance_device_enrollment',
    'workforce_guard_attendance_evidence',
    'workforce_guard_attendance_exception_update',
    'workforce_guard_attendance_qr_station',
    'workforce_guard_bulk_shift_assignment_operation_mutation',
    'workforce_guard_bulk_site_assignment_operation_mutation',
    'workforce_guard_completed_workday',
    'workforce_guard_policy_restore_anchor',
    'workforce_guard_published_definition_delete',
    'workforce_guard_shift_default_assignment',
    'workforce_guard_shift_default_operation_mutation',
    'workforce_guard_shift_segment_mutation',
    'workforce_guard_shift_team_default_assignment',
    'workforce_guard_shift_team_default_operation_mutation',
    'workforce_guard_site_assignment_mutation',
    'workforce_guard_site_geofence_revision_mutation',
    'workforce_h5_reject_immutable_mutation',
    'workforce_reject_access_grant_mutation',
    'workforce_reject_access_grant_revocation_mutation',
    'workforce_reject_attendance_review_case_mutation',
    'workforce_reject_employment_event_mutation',
    'workforce_reject_evidence_assessment_mutation',
    'workforce_reject_exception_case_mutation',
    'workforce_reject_exception_decision_mutation',
    'workforce_reject_exception_employee_response_mutation',
    'workforce_reject_immutable_mutation',
    'workforce_reject_site_transition_mutation',
    'workforce_reject_workday_reopen_mutation',
    'workforce_reject_workday_schedule_snapshot_mutation',
    -- Released holds only: an active one means «keep this», and still refuses.
    'workforce_guard_legal_hold_mutation'
  ];
BEGIN
  FOREACH guard IN ARRAY guards LOOP
    SELECT pg_get_functiondef(p.oid) INTO body
    FROM pg_proc p
    WHERE p.oid = to_regprocedure(quote_ident(guard) || '()');
    IF body IS NULL THEN
      RAISE EXCEPTION 'work history guard % is missing', guard;
    END IF;
    CONTINUE WHEN body LIKE '%work_history_goes_with_tenant%';

    exemption := E'\nBEGIN\n  IF TG_OP = ''DELETE'' THEN\n    IF work_history_goes_with_tenant(OLD."organizationId")'
      || CASE WHEN guard = 'workforce_guard_legal_hold_mutation' THEN ' AND OLD."status" = ''RELEASED''' ELSE '' END
      || E' THEN\n      RETURN OLD;\n    END IF;\n  END IF;\n';
    -- No 'g': only the function's own first BEGIN.
    patched := regexp_replace(body, E'\\nBEGIN[ \\t]*\\n', exemption);
    IF patched = body THEN
      RAISE EXCEPTION 'work history guard % has no body to extend', guard;
    END IF;
    EXECUTE patched;
  END LOOP;
END;
$migration$;
