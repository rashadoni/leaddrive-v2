-- A demo is asked for in a real company's name and opened by the owner (src/lib/access-gate).
--
-- `voen` is what the form asks and the tax registry confirms; of the registry's answer only the
-- company's name (in `company`) and whether it could be asked at all are kept — nothing else about
-- the company (owner, 2026-12-27: «его налоговые данные мне не нужны, я просто хочу, чтоб
-- реальный клиент был»). Requests from before this day have none of it.
ALTER TABLE "demo_requests"
  ADD COLUMN "voen" TEXT,
  ADD COLUMN "registryState" TEXT,
  ADD COLUMN "noCopyAt" TIMESTAMP(3);

CREATE INDEX "demo_requests_voen_idx" ON "demo_requests"("voen");

ALTER TABLE "demo_requests"
  ADD CONSTRAINT "demo_requests_voen_check" CHECK ("voen" IS NULL OR "voen" ~ '^[0-9]{10}$'),
  ADD CONSTRAINT "demo_requests_registry_state_check" CHECK (("registryState" IS NULL) = ("voen" IS NULL) AND ("registryState" IS NULL OR "registryState" IN ('active', 'unchecked')));
