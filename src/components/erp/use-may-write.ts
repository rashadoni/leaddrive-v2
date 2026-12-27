"use client"

import { useCallback } from "react"
import { useSession } from "next-auth/react"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { effectiveProfile, erpRights, rightsOfProfile } from "@/lib/erp/access"
import type { StockKind } from "@/lib/erp/documents"

/**
 * Whether this person's profile lets them write a document of a kind: a seller is not offered «Qəbul et» (ERP card 023).
 * Without a profile the page's own `mayWrite` decides, as before; the server decides in any case.
 */
export function useMayWriteKind(): (kind: StockKind) => boolean {
  const { data } = useSession()
  const user = data?.user as { role?: string; erpProfile?: string | null } | undefined
  const profile = effectiveProfile(user?.role, user?.erpProfile)
  return useCallback((kind) => { const may = profile ? rightsOfProfile(profile) : null; return !may || (kind === "sale" || kind === "customer_return" ? may.sell : kind === "receipt_correction" ? may.stock && may.cost : may.stock) }, [profile])
}

/** Whether a payment is offered from an invoice: «Бухгалтерия» is there and this person writes payments (card 034). */
export function useMayPay(): boolean {
  const { data } = useSession()
  const modules = useOrgModules()
  const user = data?.user as { role?: string; erpProfile?: string | null } | undefined
  return modules.has("accounting") && Boolean(user?.role) && erpRights({ role: user!.role!, erpProfile: user!.erpProfile }).money
}

/** Whether «Этот НДС не зачитываем» is offered from a receipt: whoever keeps the books decides it (card 040a, rule P-13). */
export function useMayWriteOff(): boolean {
  const { data } = useSession()
  const modules = useOrgModules()
  const user = data?.user as { role?: string; erpProfile?: string | null } | undefined
  return modules.has("accounting") && Boolean(user?.role) && erpRights({ role: user!.role!, erpProfile: user!.erpProfile }).operations
}
