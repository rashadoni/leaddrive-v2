-- «Sorğular» — a person asks, the right person decides (docs/module-plans/sign-approvals.md, step 2;
-- owner 2026-12-13, «Давай»). Leave, expenses, purchases and the organization's own kinds; decided in
-- the CRM or in the employees' Telegram bot.
--
--  * approval_types    — a kind as the organization changed it; the four ready ones live in code.
--  * approval_requests — what is asked; frozen once sent, only its status moves.
--  * approval_steps    — who decides, in order; one active step at a time.
--  * approval_events   — what happened, append-only.
--  * approval_files    — the receipts, sealed on disk.
--  * users.managerId   — «Rəhbəri».
--
-- Additive: the previous build knows none of it.
ALTER TABLE "users" ADD COLUMN "managerId" TEXT;
ALTER TABLE "users" ADD CONSTRAINT "users_managerId_fkey"
  FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "users" ADD CONSTRAINT "users_manager_not_self_check" CHECK ("managerId" IS NULL OR "managerId" <> "id");

CREATE TABLE "approval_types" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT,
  "fields" JSONB NOT NULL,
  "steps" JSONB NOT NULL,
  "remindDaily" BOOLEAN NOT NULL DEFAULT true,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "approval_types_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_types_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "approval_types_organizationId_key_key" ON "approval_types"("organizationId", "key");
-- A kind of the organization's own has a name; only the ready four may go without.
ALTER TABLE "approval_types" ADD CONSTRAINT "approval_types_name_check"
  CHECK ("name" IS NOT NULL OR "key" IN ('leave', 'expense', 'purchase', 'free'));

CREATE TABLE "approval_requests" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "typeKey" TEXT NOT NULL,
  "typeName" TEXT,
  "title" TEXT,
  "note" TEXT,
  "amount" DECIMAL(14,2),
  "currency" TEXT,
  "date" DATE,
  "periodStart" DATE,
  "periodEnd" DATE,
  "startTime" TEXT,
  "endTime" TEXT,
  "items" JSONB NOT NULL DEFAULT '[]',
  "companyId" TEXT,
  "contactId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "remindDaily" BOOLEAN NOT NULL DEFAULT true,
  "createdBy" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "approval_requests_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "approval_requests_organizationId_number_key" ON "approval_requests"("organizationId", "number");
CREATE UNIQUE INDEX "approval_requests_organizationId_createdBy_requestKey_key" ON "approval_requests"("organizationId", "createdBy", "requestKey");
CREATE INDEX "approval_requests_organizationId_status_createdAt_idx" ON "approval_requests"("organizationId", "status", "createdAt");
CREATE INDEX "approval_requests_companyId_idx" ON "approval_requests"("companyId");
CREATE INDEX "approval_requests_contactId_idx" ON "approval_requests"("contactId");
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_status_check"
  CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn') AND (("status" = 'pending') = ("decidedAt" IS NULL)));
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_shape_check"
  CHECK (
    ("amount" IS NULL) = ("currency" IS NULL) AND ("amount" IS NULL OR "amount" > 0)
    AND ("periodStart" IS NULL) = ("periodEnd" IS NULL) AND ("periodStart" IS NULL OR "periodEnd" >= "periodStart")
    AND ("startTime" IS NULL) = ("endTime" IS NULL)
    AND ("startTime" IS NULL OR ("startTime" ~ '^[0-2][0-9]:[0-5][0-9]$' AND "endTime" ~ '^[0-2][0-9]:[0-5][0-9]$' AND "periodStart" = "periodEnd" AND "endTime" > "startTime"))
  );

-- What was asked is what was decided: after «Göndər» only the status moves. A card that is deleted
-- (SET NULL) lets go of the request, a request is never moved to another card.
CREATE OR REPLACE FUNCTION approval_requests_frozen_fn()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW."organizationId", NEW."number", NEW."typeKey", NEW."typeName", NEW."title", NEW."note", NEW."amount", NEW."currency", NEW."date",
      NEW."periodStart", NEW."periodEnd", NEW."startTime", NEW."endTime", NEW."items", NEW."createdBy", NEW."requestKey")
     IS DISTINCT FROM
     (OLD."organizationId", OLD."number", OLD."typeKey", OLD."typeName", OLD."title", OLD."note", OLD."amount", OLD."currency", OLD."date",
      OLD."periodStart", OLD."periodEnd", OLD."startTime", OLD."endTime", OLD."items", OLD."createdBy", OLD."requestKey")
     OR (NEW."companyId" IS NOT NULL AND NEW."companyId" IS DISTINCT FROM OLD."companyId")
     OR (NEW."contactId" IS NOT NULL AND NEW."contactId" IS DISTINCT FROM OLD."contactId") THEN
    RAISE EXCEPTION 'approval_requests: what was asked does not change (request %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'pending' AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'approval_requests: already decided (request %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER approval_requests_frozen_trigger
  BEFORE UPDATE ON "approval_requests" FOR EACH ROW EXECUTE FUNCTION approval_requests_frozen_fn();

CREATE TABLE "approval_steps" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "who" TEXT NOT NULL,
  "approverIds" TEXT[],
  "status" TEXT NOT NULL DEFAULT 'waiting',
  "activatedAt" TIMESTAMP(3),
  "remindedAt" TIMESTAMP(3),
  "reminders" INTEGER NOT NULL DEFAULT 0,
  "decidedBy" TEXT,
  "onBehalfOf" TEXT,
  "decidedAt" TIMESTAMP(3),
  "via" TEXT,
  CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_steps_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_steps_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "approval_steps_requestId_order_key" ON "approval_steps"("requestId", "order");
CREATE INDEX "approval_steps_organizationId_status_activatedAt_idx" ON "approval_steps"("organizationId", "status", "activatedAt");
-- One step waits for an answer at a time.
CREATE UNIQUE INDEX "approval_steps_one_active_idx" ON "approval_steps"("requestId") WHERE "status" = 'active';
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_status_check"
  CHECK (
    "who" IN ('manager', 'user', 'role', 'admin')
    AND "status" IN ('waiting', 'active', 'approved', 'rejected', 'closed')
    AND cardinality("approverIds") > 0
    AND ("status" IN ('approved', 'rejected')) = ("decidedBy" IS NOT NULL AND "decidedAt" IS NOT NULL AND "via" IS NOT NULL)
    AND ("via" IS NULL OR "via" IN ('crm', 'telegram'))
  );

CREATE TABLE "approval_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "userId" TEXT,
  "text" TEXT,
  "via" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "approval_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_events_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "approval_events_requestId_createdAt_idx" ON "approval_events"("requestId", "createdAt");
CREATE INDEX "approval_events_organizationId_idx" ON "approval_events"("organizationId");
ALTER TABLE "approval_events" ADD CONSTRAINT "approval_events_kind_check"
  CHECK ("kind" IN ('submitted', 'approved', 'rejected', 'question', 'answer', 'withdrawn', 'reminded')
         AND ("kind" NOT IN ('rejected', 'question', 'answer') OR length(btrim("text")) > 0));
CREATE OR REPLACE FUNCTION approval_events_append_only_fn()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'approval_events is append-only (event %)', OLD."id" USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER approval_events_append_only_trigger
  BEFORE UPDATE ON "approval_events" FOR EACH ROW EXECUTE FUNCTION approval_events_append_only_fn();

CREATE TABLE "approval_files" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "mimeType" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "approval_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_files_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_files_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "approval_files_requestId_idx" ON "approval_files"("requestId");
CREATE INDEX "approval_files_organizationId_idx" ON "approval_files"("organizationId");

ALTER TABLE "approval_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "approval_types"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "approval_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "approval_requests"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "approval_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_steps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "approval_steps"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "approval_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "approval_events"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "approval_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "approval_files"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

-- The request's card in the employees' bot: «Təsdiqlə», «İmtina», «Sual ver».
ALTER TABLE "telegram_staff_actions" DROP CONSTRAINT IF EXISTS "telegram_staff_actions_kind_check";
ALTER TABLE "telegram_staff_actions"
  ADD CONSTRAINT "telegram_staff_actions_kind_check" CHECK ("kind" IN ('create_lead', 'create_task', 'ai_draft', 'approval_request'));
