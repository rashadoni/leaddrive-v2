-- The client a meeting is for may be a contact found or made after the meeting was booked (owner,
-- 2026-12-13: a new client of a booking becomes a contact, not a lead). The guard of canonical
-- bookings let the follow-up write the task, the lead and the calendar event without a new event
-- version, and refused the contact: every such follow-up failed, so the meeting never reached its
-- host. The contact joins that list and, like the lead, must belong to the meeting's organization.
--
-- Only the function body changes; the trigger stays. An older release never writes a contact after
-- the booking is made, so it reads and writes exactly as before. Otherwise the function is the one
-- in 20261102100000_booking_commands, word for word.
CREATE OR REPLACE FUNCTION booking_event_head_guard_fn() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  current_booking public.bookings%ROWTYPE;
  head_version BIGINT;
  event_data JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD."organizationId" ELSE NEW."organizationId" END) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.version = 0 AND NOT COALESCE((SELECT enforced FROM public.booking_workspace_release WHERE id=1), true) THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'A booking cannot be deleted by an ordinary writer' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO current_booking FROM public.bookings WHERE id = NEW.id AND "organizationId" = NEW."organizationId";
  IF NOT FOUND THEN
    -- A legacy transaction may insert/update and delete the same version-zero
    -- row before this deferred check runs. Every queued positive version still
    -- fails here, so canonicalize/downgrade/delete cannot use this exception.
    IF NEW.version = 0 AND (TG_OP = 'INSERT' OR OLD.version = 0)
       AND NOT COALESCE((SELECT enforced FROM public.booking_workspace_release WHERE id=1), true)
    THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'Booking disappeared before its event guard' USING ERRCODE = 'check_violation';
  END IF;
  -- Expand release A permits only never-canonical legacy rows. A positive
  -- aggregate can never be downgraded back into this compatibility window.
  IF current_booking.version = 0 THEN
    IF TG_OP = 'UPDATE' AND OLD.version > 0 THEN
      RAISE EXCEPTION 'A canonical booking cannot return to legacy version zero' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT COALESCE((SELECT enforced FROM public.booking_workspace_release WHERE id=1), true) THEN RETURN NULL; END IF;
  END IF;
  SELECT h."currentVersion", e.data INTO head_version, event_data
    FROM public.event_aggregate_heads h JOIN public.domain_events e
      ON e.id = h."lastEventId" AND e."organizationId" = h."organizationId"
    WHERE h."organizationId" = current_booking."organizationId"
      AND h."aggregateType" = 'booking' AND h."aggregateId" = current_booking.id;
  IF current_booking.version < 1 OR head_version IS DISTINCT FROM current_booking.version::bigint
     OR event_data->>'bookingId' IS DISTINCT FROM current_booking.id
     OR event_data->>'hostUserId' IS DISTINCT FROM current_booking."hostUserId"
     OR event_data->>'status' IS DISTINCT FROM current_booking.status
     OR (event_data->>'startsAt')::timestamptz AT TIME ZONE 'UTC' IS DISTINCT FROM current_booking."startsAt"
     OR (event_data->>'endsAt')::timestamptz AT TIME ZONE 'UTC' IS DISTINCT FROM current_booking."endsAt"
  THEN
    RAISE EXCEPTION 'Booking requires a matching canonical event and aggregate head' USING ERRCODE = 'check_violation';
  END IF;
  -- Keep legacy broken links readable/cancellable, but never attach a new
  -- foreign-tenant or missing CRM projection. Ordinary writers cannot rebind mirrors.
  IF (TG_OP = 'INSERT' OR current_booking."taskId" IS DISTINCT FROM OLD."taskId")
     AND current_booking."taskId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.tasks WHERE id = current_booking."taskId" AND "organizationId" = current_booking."organizationId")
  THEN RAISE EXCEPTION 'Booking task must belong to its organization' USING ERRCODE = 'check_violation'; END IF;
  IF (TG_OP = 'INSERT' OR current_booking."leadId" IS DISTINCT FROM OLD."leadId")
     AND current_booking."leadId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.leads WHERE id = current_booking."leadId" AND "organizationId" = current_booking."organizationId")
  THEN RAISE EXCEPTION 'Booking lead must belong to its organization' USING ERRCODE = 'check_violation'; END IF;
  IF (TG_OP = 'INSERT' OR current_booking."contactId" IS DISTINCT FROM OLD."contactId")
     AND current_booking."contactId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = current_booking."contactId" AND "organizationId" = current_booking."organizationId")
  THEN RAISE EXCEPTION 'Booking contact must belong to its organization' USING ERRCODE = 'check_violation'; END IF;
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - ARRAY['taskId','leadId','contactId','googleEventId','updatedAt','version'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['taskId','leadId','contactId','googleEventId','updatedAt','version'])
     AND current_booking.version <= OLD.version
  THEN
    RAISE EXCEPTION 'Canonical booking changes require a new event version' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
