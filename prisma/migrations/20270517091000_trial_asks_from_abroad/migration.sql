-- A trial asked for from abroad, as a demo is (the migration before this one): no VÖEN, the country instead.
ALTER TABLE "trial_signups" ADD COLUMN "abroadCountry" TEXT;

ALTER TABLE "trial_signups"
  ADD CONSTRAINT "trial_signups_abroad_check" CHECK ("abroadCountry" IS NULL OR ("abroadCountry" ~ '^[A-Z]{2}$' AND "abroadCountry" <> 'AZ' AND "voen" IS NULL));
