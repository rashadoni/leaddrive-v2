-- Production to a customer's order (docs/module-plans/manufacturing.md): what a
-- thing is made of and by which stages, with versions, and the orders the
-- workshop makes from them. Six new tables, no existing column is touched.
-- Every table is a tenant table under FORCE ROW LEVEL SECURITY.

-- CreateTable
CREATE TABLE "production_specs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "productId" TEXT,
    "unit" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'AZN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "drawingFile" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "production_specs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_spec_versions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "specId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT,
    "materials" JSONB NOT NULL DEFAULT '[]',
    "stages" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "production_spec_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_orders" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" TEXT,
    "specId" TEXT,
    "specVersion" INTEGER,
    "dealId" TEXT,
    "dealLineItemId" TEXT,
    "customerName" TEXT,
    "dueDate" DATE NOT NULL,
    "masterId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "currency" TEXT NOT NULL DEFAULT 'AZN',
    "unitPrice" DECIMAL(18,4),
    "hourlyRate" DECIMAL(18,4),
    "problem" TEXT,
    "problemNote" TEXT,
    "problemStageId" TEXT,
    "problemAt" TIMESTAMP(3),
    "note" TEXT,
    "drawingFile" TEXT,
    "overdueNotifiedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "production_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_order_materials" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "productId" TEXT,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" TEXT,
    "wastePct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(18,4),
    "state" TEXT NOT NULL DEFAULT 'buy',
    "purchaseRequestItemId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "production_order_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_order_stages" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "plannedMinutes" INTEGER NOT NULL DEFAULT 0,
    "assigneeId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "actualMinutes" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "production_order_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_order_events" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "production_order_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "production_specs_organizationId_archivedAt_idx" ON "production_specs"("organizationId", "archivedAt");

-- CreateIndex
CREATE INDEX "production_specs_organizationId_productId_idx" ON "production_specs"("organizationId", "productId");

-- CreateIndex
CREATE INDEX "production_spec_versions_organizationId_idx" ON "production_spec_versions"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "production_spec_versions_specId_version_key" ON "production_spec_versions"("specId", "version");

-- CreateIndex
CREATE INDEX "production_orders_organizationId_status_dueDate_idx" ON "production_orders"("organizationId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "production_orders_organizationId_dealId_idx" ON "production_orders"("organizationId", "dealId");

-- CreateIndex
CREATE UNIQUE INDEX "production_orders_organizationId_seq_key" ON "production_orders"("organizationId", "seq");

-- CreateIndex
CREATE INDEX "production_order_materials_organizationId_orderId_idx" ON "production_order_materials"("organizationId", "orderId");

-- CreateIndex
CREATE INDEX "production_order_stages_organizationId_orderId_idx" ON "production_order_stages"("organizationId", "orderId");

-- CreateIndex
CREATE INDEX "production_order_stages_organizationId_assigneeId_status_idx" ON "production_order_stages"("organizationId", "assigneeId", "status");

-- CreateIndex
CREATE INDEX "production_order_events_organizationId_orderId_createdAt_idx" ON "production_order_events"("organizationId", "orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "production_specs" ADD CONSTRAINT "production_specs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_spec_versions" ADD CONSTRAINT "production_spec_versions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_spec_versions" ADD CONSTRAINT "production_spec_versions_specId_fkey" FOREIGN KEY ("specId") REFERENCES "production_specs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_specId_fkey" FOREIGN KEY ("specId") REFERENCES "production_specs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_dealLineItemId_fkey" FOREIGN KEY ("dealLineItemId") REFERENCES "deal_line_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_materials" ADD CONSTRAINT "production_order_materials_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_materials" ADD CONSTRAINT "production_order_materials_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "production_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_materials" ADD CONSTRAINT "production_order_materials_purchaseRequestItemId_fkey" FOREIGN KEY ("purchaseRequestItemId") REFERENCES "purchase_request_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_stages" ADD CONSTRAINT "production_order_stages_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_stages" ADD CONSTRAINT "production_order_stages_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "production_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_events" ADD CONSTRAINT "production_order_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_order_events" ADD CONSTRAINT "production_order_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "production_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Closed vocabularies, so no writer can invent a status the screens do not know.
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_status_check"
  CHECK ("status" IN ('planned', 'in_work', 'ready', 'delivered', 'cancelled'));
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_problem_check"
  CHECK ("problem" IS NULL OR "problem" IN ('no_material', 'broken_machine', 'unclear_size', 'other'));
ALTER TABLE "production_order_materials" ADD CONSTRAINT "production_order_materials_state_check"
  CHECK ("state" IN ('have', 'buy', 'asked'));
ALTER TABLE "production_order_stages" ADD CONSTRAINT "production_order_stages_status_check"
  CHECK ("status" IN ('waiting', 'running', 'done'));

-- Amounts that cannot be: a piece count of zero, a negative price, waste over 100 %.
ALTER TABLE "production_specs" ADD CONSTRAINT "production_specs_version_check" CHECK ("version" > 0);
ALTER TABLE "production_spec_versions" ADD CONSTRAINT "production_spec_versions_version_check" CHECK ("version" > 0);
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_amounts_check"
  CHECK ("quantity" > 0 AND ("unitPrice" IS NULL OR "unitPrice" >= 0) AND ("hourlyRate" IS NULL OR "hourlyRate" >= 0));
ALTER TABLE "production_order_materials" ADD CONSTRAINT "production_order_materials_amounts_check"
  CHECK ("quantity" > 0 AND "wastePct" >= 0 AND "wastePct" <= 100 AND ("unitCost" IS NULL OR "unitCost" >= 0));
ALTER TABLE "production_order_stages" ADD CONSTRAINT "production_order_stages_minutes_check"
  CHECK ("plannedMinutes" >= 0 AND ("actualMinutes" IS NULL OR "actualMinutes" >= 0));
-- A finished stage says how long it took; a started one says when.
ALTER TABLE "production_order_stages" ADD CONSTRAINT "production_order_stages_facts_check"
  CHECK (("status" <> 'done' OR ("finishedAt" IS NOT NULL AND "actualMinutes" IS NOT NULL)) AND ("status" <> 'running' OR "startedAt" IS NOT NULL));

ALTER TABLE "production_specs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_specs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_specs"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "production_spec_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_spec_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_spec_versions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "production_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_orders"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "production_order_materials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_order_materials" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_order_materials"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "production_order_stages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_order_stages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_order_stages"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "production_order_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_order_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_order_events"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
