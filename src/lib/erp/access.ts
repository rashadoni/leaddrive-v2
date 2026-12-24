/**
 * Who does what in «Склад» and «Бухгалтерия» (ERP card 023): one of six profiles, as in 1C, instead of a row of
 * switches. The switches stay inside the profile — this file is the only place that says which. Edge-safe: no imports
 * of the server; the session, the menu, the proxy and the routes ask the same functions.
 *
 * An administrator of the organization is one here too, whatever the row says. A person without a profile has what the
 * role gives (lib/permissions.ts), as before the card.
 */
import { checkPermission, type Action, type Role } from "@/lib/permissions"
import type { RoleAccessMap } from "@/lib/role-access"

export const ERP_PROFILES = ["storekeeper", "accountant", "chief", "sales", "viewer", "administrator"] as const
export type ErpProfile = (typeof ERP_PROFILES)[number]
export type ErpScope = "warehouse" | "accounting"

/**
 * stock — posts every warehouse document; sell — «Реализация»; directories — items, companies, warehouses;
 * salePrices — sees what it is sold for; cost — sees what it was bought for and costs; money — pays; operations — enters
 * «Операции»; accounts — changes the accounts; settings — the organization's books; people — gives these profiles.
 * «money» and «operations» wait for their documents (slices 2 and 3).
 */
export const ERP_SWITCHES = ["stock", "sell", "directories", "salePrices", "cost", "money", "operations", "accounts", "settings", "people"] as const
export type ErpSwitch = (typeof ERP_SWITCHES)[number]
export type ErpRights = Readonly<Record<ErpSwitch, boolean>> & { readonly reads: Readonly<Record<ErpScope, boolean>> }

const PROFILE: Record<ErpProfile, { reads: readonly ErpScope[]; may: readonly ErpSwitch[] }> = {
  storekeeper: { reads: ["warehouse"], may: ["stock", "sell", "directories"] },
  sales: { reads: ["warehouse"], may: ["sell", "directories", "salePrices"] },
  viewer: { reads: ["warehouse", "accounting"], may: ["salePrices", "cost"] },
  accountant: { reads: ["warehouse", "accounting"], may: ["stock", "sell", "directories", "salePrices", "cost", "money", "operations"] },
  chief: { reads: ["warehouse", "accounting"], may: ["stock", "sell", "directories", "salePrices", "cost", "money", "operations", "accounts", "settings"] },
  administrator: { reads: ["warehouse", "accounting"], may: ERP_SWITCHES },
}

export function profileOf(value: unknown): ErpProfile | null {
  return typeof value === "string" && (ERP_PROFILES as readonly string[]).includes(value) ? (value as ErpProfile) : null
}

const isAdmin = (role: string | null | undefined) => role === "admin" || role === "superadmin"

/** The profile a person works under: the stored one; an administrator's is always the administrator's; nobody's else — null. */
export function effectiveProfile(role: string | null | undefined, stored: unknown): ErpProfile | null {
  if (isAdmin(role)) return "administrator"
  // An outside reviewer only reads, and only the sections named at their grant.
  return role === "reviewer" ? null : profileOf(stored)
}

/** What the session carries: the profile that was given. An administrator's follows from the role and is not carried. */
export const sessionProfile = (role: string | null | undefined, stored: unknown): ErpProfile | undefined => (isAdmin(role) ? undefined : effectiveProfile(role, stored) ?? undefined)

export function rightsOfProfile(profile: ErpProfile): ErpRights {
  const { reads, may } = PROFILE[profile]
  return {
    ...(Object.fromEntries(ERP_SWITCHES.map((one) => [one, may.includes(one)])) as Record<ErpSwitch, boolean>),
    reads: { warehouse: reads.includes("warehouse"), accounting: reads.includes("accounting") },
  }
}

export interface ErpPerson { role: string; erpProfile?: string | null }

/** What this person may do. Without a profile — the role's own rights, prices seen as they always were by whoever reads. */
export function erpRights(person: ErpPerson, roleAccess?: RoleAccessMap | null): ErpRights {
  const profile = effectiveProfile(person.role, person.erpProfile)
  if (profile) return rightsOfProfile(profile)
  const has = (scope: ErpScope, action: Action) => checkPermission(person.role as Role, scope, action, roleAccess)
  const stock = has("warehouse", "write"), books = has("accounting", "write")
  return {
    stock, sell: stock, directories: stock, salePrices: true, cost: true,
    money: books, operations: books, accounts: books, settings: books, people: false,
    reads: { warehouse: has("warehouse", "read"), accounting: has("accounting", "read") },
  }
}

const isScope = (scope: string): scope is ErpScope => scope === "warehouse" || scope === "accounting"

/**
 * Which switch a changing request of the two sections needs, by its address — so that a new route is closed to a
 * profile until its address is named here. The first line that fits wins.
 */
const NEEDS: readonly (readonly [RegExp, ErpSwitch])[] = [
  [/^\/api\/v1\/warehouse\/documents\/sale(\/|$)/, "sell"],
  [/^\/api\/v1\/warehouse\/invoices(\/|$)/, "sell"],
  [/^\/api\/v1\/warehouse\/documents(\/|$)/, "stock"],
  [/^\/api\/v1\/warehouse\/(nomenclature|nomenclature-groups|units|counterparties|warehouses|cost-items|other-income-expenses)(\/|$)/, "directories"],
  [/^\/api\/v1\/warehouse\/(file-load|posting-settings)(\/|$)/, "settings"],
  [/^\/api\/v1\/accounting\/(accounts|account-rules)(\/|$)/, "accounts"],
  [/^\/api\/v1\/accounting\/access(\/|$)/, "people"],
  [/^\/api\/v1\/accounting\/(legal-entities|parameters)(\/|$)/, "settings"],
]
export const switchOfPath = (pathname: string): ErpSwitch | null => NEEDS.find(([address]) => address.test(pathname))?.[1] ?? null

/**
 * The answer of a person's profile to «may they do this»: null — the profile has no say (another section, or no
 * profile), and the role decides as everywhere.
 */
export function profileAnswer(person: ErpPerson, scope: string, action: Action, pathname?: string): boolean | null {
  if (!isScope(scope)) return null
  const profile = effectiveProfile(person.role, person.erpProfile)
  if (!profile || isAdmin(person.role)) return null
  const rights = rightsOfProfile(profile)
  if (!rights.reads[scope]) return false
  if (action === "read" || action === "export") return true
  const needed = pathname ? switchOfPath(pathname) : null
  return needed ? rights[needed] : profile === "administrator"
}
