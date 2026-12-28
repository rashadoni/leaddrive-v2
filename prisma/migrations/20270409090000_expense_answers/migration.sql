-- «Xərclərə nəzər» (owner 2026-12-27, docs/mockups/owner-money): what a person answered about an expense the program
-- pointed at — «I will act on it» or «it is right». The expenses themselves are found in the bank's lines each time.
CREATE TABLE "expense_answers" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  -- Which expense: its kind and the lines or the payee it is about (src/lib/finance/bank-statement/expenses.ts).
  "key" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "answeredBy" TEXT,
  "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "expense_answers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "expense_answers_answer_check" CHECK ("answer" IN ('act', 'fine')),
  CONSTRAINT "expense_answers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "expense_answers_organizationId_key_key" ON "expense_answers"("organizationId", "key");

ALTER TABLE "expense_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expense_answers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "expense_answers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
