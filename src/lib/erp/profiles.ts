/** The names of the profiles and whose is whose (ERP card 023). Imports only the role ids: the sign-in reads it; what a profile opens is lib/erp/access.ts. */
import { baseRoleOf } from "@/lib/role-ids"

export const ERP_PROFILES = ["storekeeper", "accountant", "chief", "sales", "viewer", "administrator"] as const
export type ErpProfile = (typeof ERP_PROFILES)[number]

export function profileOf(value: unknown): ErpProfile | null {
  return typeof value === "string" && (ERP_PROFILES as readonly string[]).includes(value) ? (value as ErpProfile) : null
}

export const isAdmin = (role: string | null | undefined) => role === "admin" || role === "superadmin"

/** A role that is this work; a profile given to the person by name stands above it. */
const ROLE_PROFILE: Record<string, ErpProfile> = { accountant: "accountant", storekeeper: "storekeeper" }

/** The profile a person works under: the stored one, else what the role says; an administrator's is always the administrator's; nobody's else — null. */
export function effectiveProfile(role: string | null | undefined, stored: unknown): ErpProfile | null {
  if (isAdmin(role)) return "administrator"
  // An outside reviewer only reads, and only the sections named at their grant.
  return role === "reviewer" ? null : profileOf(stored) ?? profileOf(ROLE_PROFILE[baseRoleOf(role)])
}

/** What the session carries: the profile that was given. An administrator's follows from the role and is not carried. */
export const sessionProfile = (role: string | null | undefined, stored: unknown): ErpProfile | undefined => (isAdmin(role) ? undefined : effectiveProfile(role, stored) ?? undefined)
