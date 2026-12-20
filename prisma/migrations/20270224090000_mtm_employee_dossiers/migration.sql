-- Personnel → the employee's card (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», «Давай»;
-- src/lib/mtm/employee-dossier-store.ts): what HR keeps about a person beyond the working card — the legal
-- name, the identity document, family, education, military registration and the labour contract's terms.
-- One JSON per card, sealed with the organization's key; the whole FİN is found only by its blind index.
--
-- Additive: a new table the previous build neither reads nor writes. It goes with its card and with its
-- organization: personal data does not outlive either.
CREATE TABLE "mtm_employee_dossiers" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "dossier" TEXT NOT NULL,
  "finBlindIndex" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_employee_dossiers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_employee_dossiers_version_check" CHECK ("version" >= 1),
  CONSTRAINT "mtm_employee_dossiers_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employee_dossiers_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_employee_dossiers_organizationId_agentId_key" ON "mtm_employee_dossiers"("organizationId", "agentId");
CREATE INDEX "mtm_employee_dossiers_organizationId_finBlindIndex_idx" ON "mtm_employee_dossiers"("organizationId", "finBlindIndex");

ALTER TABLE "mtm_employee_dossiers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employee_dossiers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employee_dossiers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
