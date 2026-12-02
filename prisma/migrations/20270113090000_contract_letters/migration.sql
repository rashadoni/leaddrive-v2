-- Letters to the other side of a contract, written and sent from the contract (owner 2026-12-02, mock
-- «Договор после подписи», screen «Письмо контрагенту», «Давай»; src/lib/clm/contract-letters.ts): a refusal
-- to renew, a termination by agreement or with notice, a claim. The text is frozen as sent; the PDF is a
-- contract file of purpose 'letter'.
--
-- Additive: a new table the previous build neither reads nor writes.
CREATE TABLE "contract_letters" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "contractId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "letterDate" TIMESTAMP(3) NOT NULL,
  "lang" TEXT NOT NULL,
  "effectiveDate" TIMESTAMP(3),
  "days" INTEGER,
  "claimText" TEXT,
  "body" TEXT NOT NULL,
  "via" TEXT NOT NULL,
  "sentTo" TEXT,
  "emailStatus" TEXT,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentBy" TEXT,
  "fileId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contract_letters_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "contract_letters_kind_check" CHECK ("kind" IN ('non_renewal', 'termination_agreement', 'termination_notice', 'claim')),
  CONSTRAINT "contract_letters_lang_check" CHECK ("lang" IN ('az', 'ru', 'en')),
  CONSTRAINT "contract_letters_number_check" CHECK ("number" > 0),
  CONSTRAINT "contract_letters_days_check" CHECK ("days" IS NULL OR ("days" > 0 AND "days" <= 365)),
  -- A claim says what is wrong; IS NOT NULL first: a NULL inside the CHECK would make it unknown, and that passes.
  CONSTRAINT "contract_letters_claim_check" CHECK ("kind" <> 'claim' OR ("claimText" IS NOT NULL AND length(btrim("claimText")) > 0)),
  CONSTRAINT "contract_letters_via_check" CHECK (
    ("via" = 'email' AND "sentTo" IS NOT NULL AND length(btrim("sentTo")) > 0)
    OR ("via" = 'paper' AND "emailStatus" IS NULL)
  ),
  CONSTRAINT "contract_letters_email_status_check" CHECK ("emailStatus" IS NULL OR "emailStatus" IN ('sent', 'failed')),
  CONSTRAINT "contract_letters_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "contract_letters_contractId_fkey"
    FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "contract_letters_fileId_fkey"
    FOREIGN KEY ("fileId") REFERENCES "contract_files"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "contract_letters_contractId_number_key" ON "contract_letters"("contractId", "number");
CREATE INDEX "contract_letters_organizationId_contractId_idx" ON "contract_letters"("organizationId", "contractId");
CREATE INDEX "contract_letters_fileId_idx" ON "contract_letters"("fileId");

ALTER TABLE "contract_letters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract_letters" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contract_letters"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
