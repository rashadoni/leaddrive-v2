import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import type { ReserveSource } from "@/lib/erp/reserve"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission, type Role } from "@/lib/permissions"
import { prisma } from "@/lib/prisma"
import { orgRoleAccess } from "@/lib/role-access-server"
import { applyRecordFilter } from "@/lib/sharing-rules"

interface Asker { orgId: string; userId: string; role: string; hiddenModules?: string[]; erpProfile?: string | null }

/** Whether this person may open the deal, the quote or the invoice goods are kept for: the warehouse does not show what its own section would not. */
export async function sourceOpen(auth: Asker, kind: ReserveSource, id: string): Promise<boolean> {
  if (kind === "invoice") return invoicesOpen(auth)
  const scope = kind === "deal" ? "deals" : "offers"
  if (!checkPermission(auth.role as Role, scope, "read", orgRoleAccess(auth.orgId)) || !(await readerHasModule(auth, "sales"))) return false
  if (kind === "quote") return true
  return Boolean(await prisma.deal.findFirst({ where: await applyRecordFilter(auth.orgId, auth.userId, auth.role, "deal", { organizationId: auth.orgId, id }), select: { id: true } }))
}
/** The names a list may say: a customer and goods — to whoever reads the warehouse, a deal, a quote and an invoice — to whoever reads them. */
export async function sourcesNamed(auth: Asker): Promise<Record<ReserveSource, boolean>> {
  const sales = await readerHasModule(auth, "sales"), access = orgRoleAccess(auth.orgId)
  return {
    deal: sales && checkPermission(auth.role as Role, "deals", "read", access), quote: sales && checkPermission(auth.role as Role, "offers", "read", access), invoice: await invoicesOpen(auth),
  }
}
export const mayKeep = (auth: Asker): boolean => rightsOf(auth).sell
