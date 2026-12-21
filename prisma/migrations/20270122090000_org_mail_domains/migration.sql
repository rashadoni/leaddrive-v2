-- The company's own mail domain (owner 2026-12-05: «Только своя почта», «Да, через домен», mockup «Почта
-- компании» — «Давай»; src/lib/company-mail). An organization connects its domain with three DNS records;
-- campaigns leave only from a verified domain, and every other letter of the organization leaves from it too.
--
-- One organization per domain across the platform: the provider account that proves the domain by DNS is
-- shared, so the unique index on "domain" is what keeps a second tenant from sending as a domain someone
-- else proved. Postgres checks it under RLS as well — the row of another organization stays invisible, the
-- conflict does not.
--
-- Additive: a new table the previous build neither reads nor writes.
CREATE TABLE "org_mail_domains" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "domain" TEXT NOT NULL,
  "providerDomainId" TEXT,
  "fromEmail" TEXT NOT NULL,
  "fromName" TEXT NOT NULL,
  "replyTo" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "records" JSONB NOT NULL DEFAULT '[]',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkedAt" TIMESTAMP(3),
  "verifiedAt" TIMESTAMP(3),
  CONSTRAINT "org_mail_domains_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "org_mail_domains_status_check" CHECK ("status" IN ('pending', 'verified', 'failed')),
  CONSTRAINT "org_mail_domains_domain_check" CHECK ("domain" = lower("domain") AND "domain" ~ '^[a-z0-9.-]+\.[a-z0-9-]+$'),
  CONSTRAINT "org_mail_domains_from_check" CHECK (lower("fromEmail") LIKE '%@' || "domain"),
  CONSTRAINT "org_mail_domains_verified_check" CHECK ("status" <> 'verified' OR ("verifiedAt" IS NOT NULL AND "providerDomainId" IS NOT NULL)),
  CONSTRAINT "org_mail_domains_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "org_mail_domains_organizationId_key" ON "org_mail_domains"("organizationId");
CREATE UNIQUE INDEX "org_mail_domains_domain_key" ON "org_mail_domains"("domain");
CREATE UNIQUE INDEX "org_mail_domains_providerDomainId_key" ON "org_mail_domains"("providerDomainId");

ALTER TABLE "org_mail_domains" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_mail_domains" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "org_mail_domains"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
