/** The names of the profiles and whose is whose (ERP card 023). Imports nothing: the sign-in reads it; what a profile opens is lib/erp/access.ts. */
export const ERP_PROFILES = ["storekeeper", "accountant", "chief", "sales", "viewer", "administrator"] as const
export type ErpProfile = (typeof ERP_PROFILES)[number]

export function profileOf(value: unknown): ErpProfile | null {
  return typeof value === "string" && (ERP_PROFILES as readonly string[]).includes(value) ? (value as ErpProfile) : null
}

export const isAdmin = (role: string | null | undefined) => role === "admin" || role === "superadmin"

/** The profile a person works under: the stored one; an administrator's is always the administrator's; nobody's else — null. */
export function effectiveProfile(role: string | null | undefined, stored: unknown): ErpProfile | null {
  if (isAdmin(role)) return "administrator"
  // An outside reviewer only reads, and only the sections named at their grant.
  return role === "reviewer" ? null : profileOf(stored)
}

/** What the session carries: the profile that was given. An administrator's follows from the role and is not carried. */
export const sessionProfile = (role: string | null | undefined, stored: unknown): ErpProfile | undefined => (isAdmin(role) ? undefined : effectiveProfile(role, stored) ?? undefined)
