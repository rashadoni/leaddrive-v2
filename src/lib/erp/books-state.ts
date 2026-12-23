/**
 * What the books of an organization already hold, as its settings ask it (ERP card 010). Posting came with card 015:
 * the last posted day reads the heads of the postings of documents in force. No month is closed before the card of the
 * closing date: its question here reads its own table then — `erp-settings-history.test.ts` holds them to it.
 */
import { prisma } from "@/lib/prisma"

/** The last day with a posted document of the organization, not earlier than `from` (YYYY-MM-DD). */
export async function lastPostedDay(orgId: string, legalEntityId: string, from: string): Promise<string | null> {
  const [row] = (await prisma.$queryRaw`
    SELECT to_char(max(p."date"), 'YYYY-MM-DD') AS "day" FROM "erp_postings" p
      JOIN "erp_documents" d ON d."organizationId" = p."organizationId" AND d."id" = p."documentId"
     WHERE p."organizationId" = ${orgId} AND d."legalEntityId" = ${legalEntityId} AND d."state" = 'posted'
       AND p."date" >= ${from}::date`) as { day: string | null }[]
  return row?.day ?? null
}

/** The day the books are closed through; null — nothing is closed. */
export async function closedThrough(_orgId: string, _legalEntityId: string): Promise<string | null> {
  return null
}
