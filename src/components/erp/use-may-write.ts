"use client"

import { useCallback } from "react"
import { useSession } from "next-auth/react"
import { effectiveProfile, rightsOfProfile } from "@/lib/erp/access"
import type { DocumentKind } from "@/lib/erp/documents"

/**
 * Whether this person's profile lets them write a document of a kind: a seller is not offered «Qəbul et» (ERP card 023).
 * Without a profile the page's own `mayWrite` decides, as before; the server decides in any case.
 */
export function useMayWriteKind(): (kind: DocumentKind) => boolean {
  const { data } = useSession()
  const user = data?.user as { role?: string; erpProfile?: string | null } | undefined
  const profile = effectiveProfile(user?.role, user?.erpProfile)
  return useCallback((kind) => { const may = profile ? rightsOfProfile(profile) : null; return !may || (kind === "sale" ? may.sell : may.stock) }, [profile])
}
