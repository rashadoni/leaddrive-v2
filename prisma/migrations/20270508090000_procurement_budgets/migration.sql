-- «Təchizat», stage 3 (docs/module-plans/procurement-merge.md): who buys and out of what money.
CREATE TABLE "procurement_departments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_departments_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "procurement_budgets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT '',
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "warnPct" INTEGER NOT NULL DEFAULT 80,
    "onOver" TEXT NOT NULL DEFAULT 'ask',
    "status" TEXT NOT NULL DEFAULT 'open',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "procurement_budgets_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_budgets" ADD CONSTRAINT "procurement_budgets_shape_check" CHECK ("amount" >= 0 AND "periodEnd" >= "periodStart" AND "warnPct" BETWEEN 1 AND 100 AND "onOver" IN ('ask', 'warn') AND "status" IN ('open', 'closed'));
CREATE TABLE "procurement_budget_events" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "was" DECIMAL(18,2),
    "amount" DECIMAL(18,2),
    "reason" TEXT,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_budget_events_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_budget_events" ADD CONSTRAINT "procurement_budget_events_kind_check" CHECK ("kind" IN ('created', 'amount', 'carried_in', 'carried_out', 'closed', 'reopened', 'over'));

ALTER TABLE "purchase_requests" ADD COLUMN "departmentId" TEXT, ADD COLUMN "category" TEXT;
-- The budget is chosen once, when the order is sent for approval; its sum in the company's currency is kept with it.
ALTER TABLE "purchase_orders" ADD COLUMN "departmentId" TEXT, ADD COLUMN "category" TEXT, ADD COLUMN "budgetId" TEXT, ADD COLUMN "budgetAmount" DECIMAL(18,2);

CREATE UNIQUE INDEX "procurement_departments_name_key" ON "procurement_departments"("organizationId", lower("name")) WHERE "isActive";
CREATE INDEX "procurement_budgets_organizationId_departmentId_idx" ON "procurement_budgets"("organizationId", "departmentId");
CREATE INDEX "procurement_budget_events_organizationId_budgetId_idx" ON "procurement_budget_events"("organizationId", "budgetId");
CREATE INDEX "purchase_orders_organizationId_budgetId_idx" ON "purchase_orders"("organizationId", "budgetId");

ALTER TABLE "procurement_departments" ADD CONSTRAINT "procurement_departments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_budgets" ADD CONSTRAINT "procurement_budgets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_budget_events" ADD CONSTRAINT "procurement_budget_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_budgets" ADD CONSTRAINT "procurement_budgets_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "procurement_departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_budget_events" ADD CONSTRAINT "procurement_budget_events_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "procurement_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "procurement_departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "procurement_departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "procurement_budgets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "procurement_departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_departments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_departments"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_budgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_budgets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_budgets"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_budget_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_budget_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_budget_events"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
