-- A booking is its own "lead" conversion (owner 2026-12-13: a new client of a booking becomes a
-- contact, not a lead). Ad conversions queue the booking itself, so the event names it.
ALTER TABLE "ad_conversion_events" DROP CONSTRAINT IF EXISTS "ad_conversion_events_entity_check";
ALTER TABLE "ad_conversion_events" ADD CONSTRAINT "ad_conversion_events_entity_check" CHECK ("entityType" IN ('lead', 'deal', 'booking'));
