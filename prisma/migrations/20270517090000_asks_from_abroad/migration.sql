-- A company outside Azerbaijan has no VÖEN (owner, 2027-01-01: «если кто-то не из Азербайджана
-- заходит, чтоб для них не спрашивал»). `abroadCountry` is the country such a request came from, as
-- Cloudflare names it, and is set only when no VÖEN was asked: the owner sees it in his letter.
ALTER TABLE "demo_requests" ADD COLUMN "abroadCountry" TEXT;
ALTER TABLE "trial_signups" ADD COLUMN "abroadCountry" TEXT;

ALTER TABLE "demo_requests"
  ADD CONSTRAINT "demo_requests_abroad_check" CHECK ("abroadCountry" IS NULL OR ("abroadCountry" ~ '^[A-Z]{2}$' AND "abroadCountry" <> 'AZ' AND "voen" IS NULL));
ALTER TABLE "trial_signups"
  ADD CONSTRAINT "trial_signups_abroad_check" CHECK ("abroadCountry" IS NULL OR ("abroadCountry" ~ '^[A-Z]{2}$' AND "abroadCountry" <> 'AZ' AND "voen" IS NULL));
