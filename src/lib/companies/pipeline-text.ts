/**
 * Open deals' money on a company's page, one figure per currency.
 *
 * There are no exchange rates in the CRM, so currencies are never added to each
 * other: 1 000 AZN and 500 USD are «1 000 AZN · 500 USD», not «1 500 ₼».
 */
export function pipelineText(
  deals: ReadonlyArray<{ valueAmount: number; currency: string | null }>,
  format: (amount: number) => string = (amount) => amount.toLocaleString(),
): string {
  const byCurrency = new Map<string, number>()
  for (const deal of deals) {
    if (!(deal.valueAmount > 0)) continue
    const currency = deal.currency || ""
    byCurrency.set(currency, (byCurrency.get(currency) || 0) + deal.valueAmount)
  }
  if (byCurrency.size === 0) return "0"
  return [...byCurrency].map(([currency, sum]) => `${format(sum)} ${currency}`.trim()).join(" · ")
}
