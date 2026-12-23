-- «MCP Connect»: a person's CRM connected to their own Claude or ChatGPT (src/lib/mcp). New table only.
CREATE TABLE "mcp_connections" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "app" TEXT NOT NULL,
  "clientRef" TEXT NOT NULL,
  "redirectUri" TEXT NOT NULL,
  "codeChallenge" TEXT NOT NULL,
  "codeExpiresAt" TIMESTAMP(3) NOT NULL,
  "codeUsedAt" TIMESTAMP(3),
  "sessionFingerprint" TEXT NOT NULL,
  "identityClaims" JSONB,
  "refreshGeneration" INTEGER NOT NULL DEFAULT 0,
  "refreshedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "callCount" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revokedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mcp_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mcp_connections_app_check" CHECK ("app" IN ('claude', 'chatgpt', 'local')),
  CONSTRAINT "mcp_connections_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "mcp_connections_person_idx" ON "mcp_connections"("organizationId", "userId");

ALTER TABLE "mcp_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mcp_connections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mcp_connections"
  USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true))
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));
