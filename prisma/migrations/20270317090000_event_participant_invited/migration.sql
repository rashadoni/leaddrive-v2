-- «Мероприятия»: an invited guest is not a registered one (owner 2026-12-23, «Да, начни»).
--
-- A person put on the guest list was stored as `registered` and took a seat at once, so an event with
-- 50 seats and 100 invitations answered «full» to everybody it had invited. From now on such a person
-- is `invited` until they answer (src/lib/events/participants.ts), and the counts are taken again.
-- `event_participants` has no organization column and no policy of its own.
UPDATE "event_participants" SET "status" = 'invited' WHERE "status" = 'registered' AND "source" = 'invited';

-- `events` is under FORCE ROW LEVEL SECURITY: without a tenant a plain UPDATE changes nothing.
DO $$
DECLARE
  had_rls boolean;
  had_force_rls boolean;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity INTO had_rls, had_force_rls
  FROM pg_class WHERE oid = 'events'::regclass;

  ALTER TABLE "events" DISABLE ROW LEVEL SECURITY;

  UPDATE "events" e SET "registeredCount" = (
    SELECT count(*) FROM "event_participants" p
    WHERE p."eventId" = e."id" AND p."status" NOT IN ('invited', 'cancelled')
  );

  IF had_rls THEN
    ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;
  END IF;
  IF had_force_rls THEN
    ALTER TABLE "events" FORCE ROW LEVEL SECURITY;
  END IF;
END
$$;

-- Somebody who signed up and is in nobody's contacts becomes a lead; the row remembers which one.
ALTER TABLE "event_participants" ADD COLUMN "leadId" TEXT;
ALTER TABLE "event_participants"
  ADD CONSTRAINT "event_participants_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "event_participants_leadId_idx" ON "event_participants"("leadId");
