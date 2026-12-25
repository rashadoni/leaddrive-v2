/**
 * Whose eyes the card is read with. Every block asks the same question its own section asks — the role, the
 * organisation's module, the module hidden on the person's card — and a block that may not be shown is absent (`null`),
 * never empty: «no invoices» and «you do not see invoices» are different things.
 */
import { getOrgModuleContext, moduleAccessDenial, type AuthResult } from "@/lib/api-auth"
import type { Action, Module } from "@/lib/permissions"

export interface CardViewer {
  orgId: string
  userId: string
  role: AuthResult["role"]
  auth: AuthResult
  can(scope: Module | string, action?: Action): boolean
}

export async function cardViewer(auth: AuthResult): Promise<CardViewer> {
  const context = auth.role === "superadmin" ? null : await getOrgModuleContext(auth.orgId)
  return {
    orgId: auth.orgId,
    userId: auth.userId,
    role: auth.role,
    auth,
    can: (scope, action = "read") => moduleAccessDenial(auth, context, scope, action) === null,
  }
}
