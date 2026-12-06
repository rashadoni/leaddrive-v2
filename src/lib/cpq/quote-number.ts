/**
 * The number a new quote gets when the manager does not type one (owner 2026-12-05: the field was
 * required and empty, and every number had to be made up by hand).
 *
 * `KP-<year>-<next in that year>`, e.g. `KP-2026-007` — the shape the create window always showed as
 * its example. The count continues the organization's highest number of that shape; a company with
 * its own numbering types its own, and the unique index (organization, number, version) stays the
 * guarantee: the route asks again when two quotes are made in the same moment.
 */
export const QUOTE_NUMBER_PREFIX = "KP"

function sequenceOf(number: string, year: number): number | null {
  const match = new RegExp(`^${QUOTE_NUMBER_PREFIX}-${year}-(\\d{1,9})$`).exec(number.trim())
  return match ? Number(match[1]) : null
}

export function nextQuoteNumber(taken: readonly string[], year: number): string {
  let highest = 0
  for (const number of taken) {
    const sequence = sequenceOf(number, year)
    if (sequence !== null && sequence > highest) highest = sequence
  }
  return `${QUOTE_NUMBER_PREFIX}-${year}-${String(highest + 1).padStart(3, "0")}`
}

type QuoteNumberReader = {
  quote: {
    findMany: (args: {
      where: { organizationId: string; quoteNumber: { startsWith: string } }
      select: { quoteNumber: true }
    }) => Promise<Array<{ quoteNumber: string }>>
  }
}

/** The number to give a quote made on `date`. Call inside the tenant's context. */
export async function suggestQuoteNumber(db: QuoteNumberReader, orgId: string, date: Date): Promise<string> {
  const year = date.getUTCFullYear()
  const rows = await db.quote.findMany({
    where: { organizationId: orgId, quoteNumber: { startsWith: `${QUOTE_NUMBER_PREFIX}-${year}-` } },
    select: { quoteNumber: true },
  })
  return nextQuoteNumber(rows.map((row) => row.quoteNumber), year)
}
