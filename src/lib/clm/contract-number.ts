/**
 * The number the contract wizard offers (owner 2026-11-30: «три вопроса в
 * мастере» — сумма, срок, номер). Until then the wizard made the number up as
 * `CONTRACT-<date and time>-<four hex characters>`, which nobody would write
 * on paper or say on the phone.
 *
 * The offer is `<year>-<next in that year>`, e.g. `2026-014`: the year is the
 * contract's own date, the count continues the organization's highest number
 * of that shape. It is only an offer — a company with its own numbering types
 * its own, and the unique index (contract-safety.ts) stays the guarantee.
 */

/** `2026-014` → 14; anything else is not one of ours. */
function sequenceOf(number: string, year: number): number | null {
  const match = new RegExp(`^${year}-(\\d{1,9})$`).exec(number.trim())
  return match ? Number(match[1]) : null
}

export function formatContractNumber(year: number, sequence: number): string {
  return `${year}-${String(sequence).padStart(3, "0")}`
}

/** The next number of `year` after the ones already taken. */
export function nextContractNumber(taken: readonly string[], year: number): string {
  let highest = 0
  for (const number of taken) {
    const sequence = sequenceOf(number, year)
    if (sequence !== null && sequence > highest) highest = sequence
  }
  return formatContractNumber(year, highest + 1)
}

type NumberReader = {
  contract: {
    findMany: (args: {
      where: { organizationId: string; contractNumber: { startsWith: string } }
      select: { contractNumber: true }
    }) => Promise<Array<{ contractNumber: string }>>
  }
}

/** The number to offer for a contract dated `date`. Call inside the tenant's context. */
export async function suggestContractNumber(db: NumberReader, orgId: string, date: Date): Promise<string> {
  const year = date.getUTCFullYear()
  const rows = await db.contract.findMany({
    where: { organizationId: orgId, contractNumber: { startsWith: `${year}-` } },
    select: { contractNumber: true },
  })
  return nextContractNumber(rows.map((row) => row.contractNumber), year)
}
