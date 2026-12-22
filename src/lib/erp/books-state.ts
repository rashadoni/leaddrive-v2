/**
 * What the books of an organization already hold, as its settings ask it (ERP card 010). Nothing is posted
 * and no month is closed before the cards that bring posting (015) and the closing date: each of them makes
 * its question here read its own table — `erp-settings-history.test.ts` fails if posting arrives without it.
 */

/** The last day with a posted document of the organization, not earlier than `from` (YYYY-MM-DD). */
export async function lastPostedDay(_orgId: string, _legalEntityId: string, _from: string): Promise<string | null> {
  return null
}

/** The day the books are closed through; null — nothing is closed. */
export async function closedThrough(_orgId: string, _legalEntityId: string): Promise<string | null> {
  return null
}
