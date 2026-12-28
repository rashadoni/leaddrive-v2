import { invoiceDefaults, numberPrefixOf } from "@/lib/invoices/defaults"
import { prisma } from "@/lib/prisma"

/**
 * The next invoice number of an organization this year: `INV-<year>-` — or the prefix «Настройки → Счета» names — and the
 * highest number after it, plus one. Another prefix starts its own count.
 *
 * «Highest» is by number, not by text. Until 2026-12-15 the last invoice was the first by text order, and one number
 * written differently — fewer digits («INV-2026-0042»), letters («INV-2026-abc») — stood first: every next number was
 * built from it and was already taken. On prod every one of LeadDrive Inc.'s 59 recurring invoices was refused so on
 * the first run of the finance job (unique (organizationId, invoiceNumber)), and the invoice form would have failed
 * the same way. A number whose rest is not digits alone is not counted.
 *
 * `client` — the transaction a caller holds, when it numbers an invoice inside one: the
 * global client inside a transaction's callback runs outside it and, under RLS, sees no rows
 * (it would number every invoice 00001).
 */
export async function generateInvoiceNumber(
  organizationId: string,
  client: { invoice: { findMany: typeof prisma.invoice.findMany }; organization?: { findUnique: typeof prisma.organization.findUnique } } = prisma,
  /** What the number would be with another beginning: the settings page shows it before it is saved. */
  typedPrefix?: string,
): Promise<string> {
  const year = new Date().getFullYear()
  const org = await client.organization?.findUnique?.({ where: { id: organizationId }, select: { settings: true } }) as { settings: unknown } | null | undefined
  const prefix = `${typedPrefix === undefined ? invoiceDefaults(org?.settings).numberPrefix : numberPrefixOf(typedPrefix)}${year}-`

  const taken = await client.invoice.findMany({
    where: { organizationId, invoiceNumber: { startsWith: prefix } },
    select: { invoiceNumber: true },
  }) as Array<{ invoiceNumber: string }>

  return `${prefix}${String(highestNumber(prefix, taken.map((row) => row.invoiceNumber)) + 1).padStart(5, "0")}`
}

/** The highest number after `prefix` among `numbers`, by value; 0 when there is none. */
export function highestNumber(prefix: string, numbers: string[]): number {
  let highest = 0
  for (const number of numbers) {
    if (!number.startsWith(prefix)) continue
    const rest = number.slice(prefix.length)
    if (!/^\d{1,12}$/.test(rest)) continue
    highest = Math.max(highest, Number(rest))
  }
  return highest
}
