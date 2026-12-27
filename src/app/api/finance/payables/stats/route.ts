import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { parseOptionalDateRange } from "@/lib/finance/date-range"
import { cents, chooseCurrency, codeOf, currenciesOf, debtOf } from "@/lib/finance/open-items"
import { loadOpenPayables } from "@/lib/finance/open-payables"
import { organizationToday } from "@/lib/finance/today"
import type { PayablesStats } from "@/lib/finance/types"

/** GET — what the organization owes, in one currency (`?currency=`; else its own). */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  // E-4.4: optional date range filter
  const rangeResult = parseOptionalDateRange(req)
  if (rangeResult.errorResponse) return rangeResult.errorResponse

  const [own, org, rows] = await Promise.all([
    resolveOrgDefaultCurrency(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    loadOpenPayables(orgId, rangeResult.dateRangeFilter),
  ])
  const { today } = organizationToday(org?.settings, new Date())
  const currencies = currenciesOf(rows, own)
  const currency = chooseCurrency(req.nextUrl.searchParams.get("currency"), currencies)
  const bills = rows.filter((row) => codeOf(row, own) === currency)

  const vendors = new Map<string, PayablesStats["topVendors"][number]>()
  for (const bill of bills) {
    const key = bill.partyId || bill.party
    const vendor = vendors.get(key) ?? { vendorName: bill.party, vendorId: bill.partyId || undefined, amount: 0, billCount: 0 }
    vendor.amount = cents(vendor.amount + bill.balance)
    vendor.billCount += 1
    vendors.set(key, vendor)
  }

  return NextResponse.json({
    data: {
      currency,
      currencies,
      ...debtOf(bills, today),
      topVendors: [...vendors.values()].sort((a, b) => b.amount - a.amount).slice(0, 10),
    },
  })
})
