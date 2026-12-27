"use client"

import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"

/**
 * What this person may do with customer invoices, as the server decides it (`/api/v1/invoices` → `invoices`): a button
 * whose request would be refused is not drawn. A salesperson and support read invoices; only an administrator deletes
 * one or takes a payment off it.
 */
export function useInvoiceAccess(): { canWrite: boolean; canDelete: boolean; canExport: boolean } {
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  return { canWrite: checkPermission(role, "invoices", "write"), canDelete: checkPermission(role, "invoices", "delete"), canExport: checkPermission(role, "invoices", "export") }
}
