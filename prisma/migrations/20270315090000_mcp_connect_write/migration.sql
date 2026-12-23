-- «MCP Connect» may create a task, a note and a lead (src/lib/mcp/write-tools.ts), for whoever allowed it.
-- Every connection made before this day was allowed to read only, and stays so.
ALTER TABLE "mcp_connections" ADD COLUMN "canWrite" BOOLEAN NOT NULL DEFAULT false;

-- One row per confirmed press: its id is the preview's own number, so a repeat answers with what was already made.
CREATE TABLE "mcp_writes" (
  "organizationId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "tool" TEXT NOT NULL,
  "entityType" TEXT,
  "entityId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mcp_writes_pkey" PRIMARY KEY ("organizationId", "id"),
  CONSTRAINT "mcp_writes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "mcp_writes_person_idx" ON "mcp_writes"("organizationId", "userId", "createdAt");

ALTER TABLE "mcp_writes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mcp_writes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mcp_writes"
  USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true))
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));
