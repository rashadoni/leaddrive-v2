/**
 * Open deals' money on a company's page, one figure per currency.
 *
 * There are no exchange rates in the CRM, so currencies are never added to each
 * other: 1 000 AZN and 500 USD are «1 000 AZN · 500 USD», not «1 500 ₼».
 */
export function pipelineText(
  deals: ReadonlyArray<{ valueAmount: number | string; currency: string | null }>,
  format: (amount: number) => string = (amount) => amount.toLocaleString(),
): string {
  const byCurrency = new Map<string, number>()
  for (const deal of deals) {
    // The API sends a deal's amount as Prisma's Decimal does — a string («8000»): added as it came,
    // it was «0» + «8000» = «08000 AZN» on the company page (fanumsec, 2026-12-07).
    const amount = Number(deal.valueAmount)
    if (!(amount > 0)) continue
    const currency = deal.currency || ""
    byCurrency.set(currency, (byCurrency.get(currency) || 0) + amount)
  }
  if (byCurrency.size === 0) return "0"
  return [...byCurrency].map(([currency, sum]) => `${format(sum)} ${currency}`.trim()).join(" · ")
}
