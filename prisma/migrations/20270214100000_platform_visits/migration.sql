-- «Открыть CRM» of a client from the platform administration (src/lib/platform-admin/visits.ts).
--
-- The visitor is a row of the client's own `users`, one per company, so that everything done on a visit
-- names «LeadDrive dəstəyi» and not one of the client's people. The row can never sign in by itself:
-- it is inactive, and 'none' is not a hash any password gives; the database keeps both. Only a visit opens it.
ALTER TABLE "users" ADD COLUMN "platformSupport" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD CONSTRAINT "users_platform_support_check"
  CHECK (NOT "platformSupport" OR (NOT "isActive" AND "passwordHash" = 'none' AND "role" = 'admin')) NOT VALID;
ALTER TABLE "users" VALIDATE CONSTRAINT "users_platform_support_check";
CREATE UNIQUE INDEX "users_platform_support_key" ON "users"("organizationId") WHERE "platformSupport";

CREATE TABLE "platform_visits" (
  "id" TEXT NOT NULL,
  "adminUserId" TEXT NOT NULL,
  -- The device's session it was opened from: signed out or removed there, the visit ends here.
  "platformSessionId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "supportUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  -- SHA-256 of the one-time ticket the browser carries from one address to the other.
  "ticketHash" TEXT NOT NULL,
  "ticketUsedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  CONSTRAINT "platform_visits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_visits_reason_check" CHECK (length(btrim("reason")) BETWEEN 3 AND 200),
  CONSTRAINT "platform_visits_length_check" CHECK ("expiresAt" <= "createdAt" + INTERVAL '30 minutes'),
  CONSTRAINT "platform_visits_ticketHash_check" CHECK ("ticketHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "platform_visits_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "platform_admins"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_visits_platformSessionId_fkey" FOREIGN KEY ("platformSessionId") REFERENCES "platform_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_visits_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_visits_supportUserId_fkey" FOREIGN KEY ("supportUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_visits_ticketHash_key" ON "platform_visits"("ticketHash");
CREATE INDEX "platform_visits_organizationId_idx" ON "platform_visits"("organizationId");
CREATE INDEX "platform_visits_platformSessionId_idx" ON "platform_visits"("platformSessionId");

ALTER TABLE "platform_visits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_visits" FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON "platform_visits"
  USING (current_setting('app.rls_bypass', true) = 'on') WITH CHECK (current_setting('app.rls_bypass', true) = 'on');
