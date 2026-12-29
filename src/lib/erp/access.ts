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
import { effectiveProfile, isAdmin, type ErpProfile } from "@/lib/erp/profiles"

export { effectiveProfile, ERP_PROFILES, profileOf, sessionProfile, type ErpProfile } from "@/lib/erp/profiles"

export type ErpScope = "warehouse" | "accounting"

/**
 * stock — posts every warehouse document; sell — «Реализация»; directories — items, companies, warehouses;
 * salePrices — sees what it is sold for; cost — sees what it was bought for and costs; prices — sets the prices of sale; money — pays; operations — enters
 * «Операции» and stornos of documents; accounts — changes the accounts; settings — the organization's books; people —
 * gives these profiles.
 */
export const ERP_SWITCHES = ["stock", "sell", "directories", "salePrices", "cost", "prices", "money", "operations", "accounts", "settings", "people"] as const
export type ErpSwitch = (typeof ERP_SWITCHES)[number]
export type ErpRights = Readonly<Record<ErpSwitch, boolean>> & { readonly reads: Readonly<Record<ErpScope, boolean>> }

const PROFILE: Record<ErpProfile, { reads: readonly ErpScope[]; may: readonly ErpSwitch[] }> = {
  storekeeper: { reads: ["warehouse"], may: ["stock", "sell", "directories"] },
  sales: { reads: ["warehouse"], may: ["sell", "directories", "salePrices"] },
  viewer: { reads: ["warehouse", "accounting"], may: ["salePrices", "cost"] },
  accountant: { reads: ["warehouse", "accounting"], may: ["stock", "sell", "directories", "salePrices", "cost", "prices", "money", "operations"] },
  chief: { reads: ["warehouse", "accounting"], may: ["stock", "sell", "directories", "salePrices", "cost", "prices", "money", "operations", "accounts", "settings"] },
  administrator: { reads: ["warehouse", "accounting"], may: ERP_SWITCHES },
}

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
    stock, sell: stock, directories: stock, salePrices: true, cost: true, prices: stock,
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
  // Goods are kept for a customer by whoever sells (card 047f); how long and whether by themselves — the chief accountant's word.
  [/^\/api\/v1\/warehouse\/reserved\/settings(\/|$)/, "settings"],
  [/^\/api\/v1\/warehouse\/reserved(\/|$)/, "sell"],
  // The prices of sale are set by whoever sees what the goods were bought for (card 047g); whether a sale may go below it — the chief accountant's word.
  [/^\/api\/v1\/warehouse\/prices\/settings(\/|$)/, "settings"],
  [/^\/api\/v1\/warehouse\/prices(\/|$)/, "prices"],
  // What follows an invoice (card 040): a buyer's goods are taken back by whoever sells.
  [/^\/api\/v1\/warehouse\/returns\/customer_return(\/|$)/, "sell"],
  [/^\/api\/v1\/warehouse\/(documents|eqaime|returns|production|supply|barcodes|labels)(\/|$)/, "stock"],
  [/^\/api\/v1\/warehouse\/(nomenclature|nomenclature-groups|units|counterparties|contracts|warehouses|cost-items|other-income-expenses)(\/|$)/, "directories"],
  [/^\/api\/v1\/warehouse\/(file-load|posting-settings)(\/|$)/, "settings"],
  [/^\/api\/v1\/accounting\/(accounts|account-rules)(\/|$)/, "accounts"],
  // «Остатки сверены», the word about the old VAT, the trial erased and the work begun are the chief accountant's (card 042a, rules A-03, A-76, I-09).
  [/^\/api\/v1\/accounting\/opening\/(sign|vat-decision|trial)(\/|$)/, "settings"],
  // «Сохранить настройки…» of a report is for whoever keeps the books; reading them needs nothing. So are «Взаимозачет НДС» of a month (card 039) and the opening balances (card 042).
  [/^\/api\/v1\/accounting\/(operations|reports|adjustments|reconciliations|vat|opening)(\/|$)/, "operations"],
  // Our bank accounts, the articles of the cash flow and the payments are for who pays (cards 031, 032); how long a debt may wait — for who keeps the settings.
  [/^\/api\/v1\/accounting\/(bank-accounts|cash-flow-items|payments|statements|advance-invoices)(\/|$)/, "money"],
  [/^\/api\/v1\/accounting\/access(\/|$)/, "people"],
  [/^\/api\/v1\/accounting\/contracts(\/|$)/, "stock"],
  // What the bank's statement says at the end of a month is written by whoever pays (card 045).
  [/^\/api\/v1\/accounting\/month\/money(\/|$)/, "money"],
  // What the workshop spent and what it has in work is written by whoever keeps the books (card 047b, rules B-513, D-5.18); the month is closed by the chief.
  [/^\/api\/v1\/accounting\/month\/output(\/|$)/, "operations"],
  // The things the company works with are kept by whoever keeps the books (card 047h).
  [/^\/api\/v1\/accounting\/assets(\/|$)/, "operations"],
  // Money given to employees and their reports are for who pays (card 047i).
  [/^\/api\/v1\/accounting\/accountable(\/|$)/, "money"],
  // Payments in currency, currency bought and a rate written by hand are for who pays (card 047j).
  [/^\/api\/v1\/accounting\/currency(\/|$)/, "money"],
  // Customs and carriage of an invoice are written by whoever keeps the books (card 047k).
  [/^\/api\/v1\/accounting\/landed(\/|$)/, "operations"],
  // «Закрытие месяца» is the chief accountant's (card 044, rule D-5.6).
  [/^\/api\/v1\/accounting\/(legal-entities|parameters|payment-terms|cost|month|ban|profit)(\/|$)/, "settings"],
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
