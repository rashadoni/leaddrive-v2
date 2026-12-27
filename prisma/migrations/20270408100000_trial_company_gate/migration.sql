-- The trial opens the way the demo does: a real company's VÖEN, and the owner's own «allow»
-- (src/lib/access-gate). Between the confirmed number and the company there is now an ask:
-- `askedAt` with the e-mail the answer goes to, and the owner's decision on it.
ALTER TABLE "trial_signups"
  ADD COLUMN "voen" TEXT,
  ADD COLUMN "registryState" TEXT,
  ADD COLUMN "noCopyAt" TIMESTAMP(3),
  ADD COLUMN "email" TEXT,
  ADD COLUMN "cameFrom" TEXT,
  ADD COLUMN "askedAt" TIMESTAMP(3),
  ADD COLUMN "decision" TEXT,
  ADD COLUMN "decidedAt" TIMESTAMP(3);

CREATE INDEX "trial_signups_voen_idx" ON "trial_signups"("voen");
CREATE INDEX "trial_signups_asked_idx" ON "trial_signups"("askedAt");

ALTER TABLE "trial_signups"
  ADD CONSTRAINT "trial_signups_voen_check" CHECK ("voen" IS NULL OR "voen" ~ '^[0-9]{10}$'),
  ADD CONSTRAINT "trial_signups_registry_state_check" CHECK (("registryState" IS NULL) = ("voen" IS NULL) AND ("registryState" IS NULL OR "registryState" IN ('active', 'unchecked'))),
  -- The answer has somewhere to go.
  ADD CONSTRAINT "trial_signups_asked_check" CHECK ("askedAt" IS NULL OR "email" IS NOT NULL),
  -- Nothing is decided before it is asked, and a decision has its moment.
  ADD CONSTRAINT "trial_signups_decision_check" CHECK (("decision" IS NULL) = ("decidedAt" IS NULL) AND ("decision" IS NULL OR ("decision" IN ('ALLOWED', 'REFUSED') AND "askedAt" IS NOT NULL)));
