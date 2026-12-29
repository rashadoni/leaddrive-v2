import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readCostFrom } from "@/lib/erp/cost-store"
import { readPostingSettings } from "@/lib/erp/counterparties-store"
import { answer, ok } from "@/lib/erp/http"

/**
 * «Проведение документов» (ERP card 013, rules A-29, A-30): read only. Stock is not written off below what is there,
 * and nothing here switches that on before rule B-314 is seen — there is no way to write it. The month the cost is
 * counted from stands beside it: it is chosen on its own page.
 */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId }) => answer(async () => {
  const [settings, costFrom] = await Promise.all([readPostingSettings(orgId), readCostFrom(prisma, orgId)])
  return ok({ settings, costFrom })
}))
