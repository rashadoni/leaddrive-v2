import { Prisma } from "@prisma/client"

/**
 * The register «Взаимозачеты НДС» as the month reads it: the events the documents wrote, and what a person said of the VAT of the previous program (card 042a,
 * rule I-09) — «зачесть» stands as paid from its month on, «уже подано» takes the sum away. Goes into a FROM under the name `v`.
 */
export const vatRegister = (orgId: string) => Prisma.sql`(
  SELECT e."organizationId", e."legalEntityId", e."side", e."event", e."date", e."settlementDocumentId", e."documentId", e."postingId", e."amount", e."vat", NULL::timestamp AS "saidAt" FROM "erp_vat_events" e WHERE e."organizationId" = ${orgId}
   UNION ALL
  SELECT q."organizationId", q."legalEntityId", 'purchase', CASE q."decision" WHEN 'take' THEN 'paid' ELSE 'written' END, COALESCE(q."month"::timestamp, TIMESTAMP '1900-01-01'), q."settlementDocumentId", q."settlementDocumentId", NULL, ROUND(q."amount" * 100 / 18, 2), q."amount", q."createdAt"
    FROM "erp_vat_decisions" q WHERE q."organizationId" = ${orgId} AND q."settlementDocumentId" IS NOT NULL) v`
