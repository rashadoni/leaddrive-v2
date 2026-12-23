import { moduleAccessDenial, type AuthResult } from "@/lib/api-auth"

/**
 * Who changes «Materiallar»: whoever changes the organization's settings — the administrator (owner 2026-12-23).
 * Everything in the library may go to a customer by itself, so an internal price list must not land there by an
 * operator's slip. Reading and sending are the inbox's own rights.
 */
export function mayEditMaterials(auth: AuthResult): boolean {
  return !moduleAccessDenial(auth, null, "settings", "write", undefined, "/api/v1/inbox/materials")
}
