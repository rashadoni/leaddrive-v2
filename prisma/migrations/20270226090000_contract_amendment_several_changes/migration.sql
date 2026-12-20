-- An amendment may change several things at once — new prices and a new term in one document (owner 2026-12-20,
-- «сделай» on «соглашение с несколькими изменениями сразу»). `changeKind` keeps its kinds in the order
-- lines, term, text joined by a comma (src/lib/clm/contract-amendment.ts, `changeKindValue`), so each set has one
-- spelling and the CHECK lists them all.
--
-- Additive: the CHECK only widens. The previous build writes single kinds, which still pass; reading a combined
-- value it treats it as a clause and applies nothing — the signed document stays the record.
ALTER TABLE "contract_documents" DROP CONSTRAINT IF EXISTS "contract_documents_change_kind_check";
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_change_kind_check" CHECK (
    -- IS NOT NULL: a NULL inside IN would make the whole CHECK unknown, and an unknown CHECK passes.
    ("kind" = 'amendment' AND "changeKind" IS NOT NULL AND "changeKind" IN (
      'lines', 'term', 'lines,term', 'text', 'lines,text', 'term,text', 'lines,term,text'
    ))
    OR ("kind" <> 'amendment' AND "changeKind" IS NULL)
  );
