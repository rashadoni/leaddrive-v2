-- The platform administration's own sign-in: devices that sign in with a fingerprint, the sessions they
-- open, one-time paper codes and a journal nobody can rewrite (src/lib/platform-admin).
--
-- None of these rows belongs to a tenant, so no tenant context may read or write them: the one policy on
-- each table is the RLS bypass, which only the platform's own code enters.

CREATE TABLE "platform_admins" (
  "userId" TEXT NOT NULL,
  -- Whose Telegram link hears about every sign-in; chosen by the administrator, never found by e-mail.
  "alertUserId" TEXT,
  -- Set once the new sign-in is proven on two devices: the password no longer opens the administration.
  "passwordSignInOffAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "platform_admins_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_admins_alertUserId_fkey" FOREIGN KEY ("alertUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "platform_passkeys" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "credentialId" TEXT NOT NULL,
  "publicKey" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0,
  "transports" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "label" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "platform_passkeys_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_passkeys_userId_fkey" FOREIGN KEY ("userId") REFERENCES "platform_admins"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_passkeys_label_check" CHECK (length("label") BETWEEN 1 AND 80)
);
CREATE UNIQUE INDEX "platform_passkeys_credentialId_key" ON "platform_passkeys"("credentialId");
CREATE INDEX "platform_passkeys_userId_idx" ON "platform_passkeys"("userId");

CREATE TABLE "platform_sessions" (
  "id" TEXT NOT NULL,
  -- SHA-256 of the cookie; the cookie itself is stored nowhere.
  "tokenHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  -- NULL: opened by a paper code. Such a session can add a device and nothing else.
  "passkeyId" TEXT,
  "ip" TEXT,
  "device" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- The last time a finger was asked for and given in this session.
  "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  CONSTRAINT "platform_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_sessions_tokenHash_check" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "platform_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "platform_admins"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "platform_sessions_passkeyId_fkey" FOREIGN KEY ("passkeyId") REFERENCES "platform_passkeys"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_sessions_tokenHash_key" ON "platform_sessions"("tokenHash");
CREATE INDEX "platform_sessions_userId_idx" ON "platform_sessions"("userId");
CREATE INDEX "platform_sessions_passkeyId_idx" ON "platform_sessions"("passkeyId");

-- One unfinished step in one browser: a challenge waiting for a finger, or a letter's code on the way to
-- a new device. Found by the hash of that browser's own short-lived cookie.
CREATE TABLE "platform_sign_in_steps" (
  "id" TEXT NOT NULL,
  "secretHash" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "userId" TEXT,
  "challenge" TEXT,
  "mailCodeHash" TEXT,
  "mailSentAt" TIMESTAMP(3),
  "mailVerifiedAt" TIMESTAMP(3),
  "tries" INTEGER NOT NULL DEFAULT 0,
  "ip" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  CONSTRAINT "platform_sign_in_steps_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_sign_in_steps_purpose_check" CHECK ("purpose" IN ('sign_in', 'register', 'new_device', 'setup')),
  CONSTRAINT "platform_sign_in_steps_secretHash_check" CHECK ("secretHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "platform_sign_in_steps_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_sign_in_steps_secretHash_key" ON "platform_sign_in_steps"("secretHash");
CREATE INDEX "platform_sign_in_steps_expiresAt_idx" ON "platform_sign_in_steps"("expiresAt");

CREATE TABLE "platform_recovery_codes" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "usedAt" TIMESTAMP(3),
  CONSTRAINT "platform_recovery_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_recovery_codes_codeHash_check" CHECK ("codeHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "platform_recovery_codes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "platform_admins"("userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_recovery_codes_userId_codeHash_key" ON "platform_recovery_codes"("userId", "codeHash");

-- Stands on its own: it outlives the account, the devices and the sessions it tells about.
CREATE TABLE "platform_events" (
  "id" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "userId" TEXT,
  "kind" TEXT NOT NULL,
  "detail" JSONB,
  "ip" TEXT,
  "device" TEXT,
  CONSTRAINT "platform_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_events_at_idx" ON "platform_events"("at" DESC);

CREATE FUNCTION "platform_events_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'platform_events is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER "platform_events_append_only_trigger"
  BEFORE UPDATE OR DELETE ON "platform_events" FOR EACH ROW EXECUTE FUNCTION "platform_events_append_only"();
CREATE TRIGGER "platform_events_no_truncate_trigger"
  BEFORE TRUNCATE ON "platform_events" FOR EACH STATEMENT EXECUTE FUNCTION "platform_events_append_only"();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_admins', 'platform_passkeys', 'platform_sessions', 'platform_sign_in_steps', 'platform_recovery_codes', 'platform_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY platform_only ON %I USING (current_setting(''app.rls_bypass'', true) = ''on'') WITH CHECK (current_setting(''app.rls_bypass'', true) = ''on'')', t);
  END LOOP;
END;
$$;
