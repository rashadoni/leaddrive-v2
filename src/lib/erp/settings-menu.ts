/**
 * «Главное → Настройки» of the books (ERP card 008): what the section consists of, in the
 * order the settings are filled in. A form that is not there yet has no `href`; the card
 * that brings it writes its address here. «Проведение документов» lives with «Склад» (card 013): it is
 * about stock first.
 */
export type SettingsItemId =
  | "functionality" | "organizations" | "policy" | "taxes" | "chart"
  | "opening" | "parameters" | "posting" | "access" | "accountRules" | "money" | "ban"

export interface SettingsItem { id: SettingsItemId; href?: string }

const HOME = "/accounting/settings"
export const SETTINGS_GROUPS: readonly { id: "settings" | "start" | "administration"; items: readonly SettingsItem[] }[] = [
  {
    id: "settings",
    items: [
      { id: "functionality", href: `${HOME}/functionality` },
      { id: "organizations", href: `${HOME}/organizations` },
      { id: "policy", href: `${HOME}/policy` },
      { id: "taxes", href: `${HOME}/taxes` },
      { id: "chart", href: `${HOME}/chart` },
      { id: "accountRules", href: `${HOME}/accounts` },
      // «Банковские счета», «Сроки оплаты», «Статьи движения денежных средств» (card 031).
      { id: "money", href: `${HOME}/money` },
    ],
  },
  { id: "administration", items: [{ id: "parameters", href: `${HOME}/parameters` }, { id: "posting", href: "/warehouse/posting" }, { id: "access", href: `${HOME}/access` }, { id: "ban", href: `${HOME}/ban` }] },
  { id: "start", items: [{ id: "opening", href: `${HOME}/opening` }] },
]

/** The order an organization is prepared in. The opening balances are always the last. */
export const SETUP_ORDER = ["functionality", "parameters", "policy", "taxes", "directories", "opening"] as const

/** «Параметры учёта»: one for the whole tenant, no history. */
export const ACCOUNTING_PARAMETERS: readonly { id: "chartSetup" | "customerTerms" | "supplierTerms" | "vat"; href?: string }[] = [
  { id: "chartSetup", href: `${HOME}/parameters/chart` }, { id: "customerTerms", href: `${HOME}/money` }, { id: "supplierTerms", href: `${HOME}/money` },
  // «НДС → Способ расчёта НДС» (card 014, rule N-09a).
  { id: "vat", href: `${HOME}/parameters/vat` },
]

export const settingsHref = (id: string): string | undefined =>
  SETTINGS_GROUPS.flatMap((group) => group.items).find((item) => item.id === id)?.href

/** How each setting stands now, for its tile (settings-state-store.ts). */
export interface SettingsState {
  /** The company's day: YYYY-MM-DD. */
  today: string
  organizations: { count: number; name: string; withoutVoen: number }
  policy: { vatSplit: boolean }
  taxes: { vatPayer: boolean; profitRate: string | null }
  chart: { accounts: number }
  accountRules: { own: number }
  money: { banks: number; customerDays: number; supplierDays: number; invoiceDays: number }
  parameters: { vatOnTop: boolean }
  posting: { costFrom: string | null; negative: boolean }
  access: { people: number }
  ban: { until: string | null }
  opening: { on: string | null; entered: boolean; live: boolean }
  /** There are goods and contracts to write documents with. */
  directories: boolean
}
/**
 * What asks to be looked at: an organization without its VÖEN, a VAT payer whose sales keep the VAT inside the income — it stands on the customer's account twice and the check of a month
 * shows a difference (rule S-01a) —, goods whose cost nobody counts yet, balances that are not entered.
 */
export function settingWaits(id: SettingsItemId | "directories", state: SettingsState): boolean {
  if (id === "organizations") return !state.organizations.count || state.organizations.withoutVoen > 0
  if (id === "policy") return state.taxes.vatPayer && !state.policy.vatSplit
  if (id === "posting") return !state.posting.costFrom
  if (id === "opening") return !state.opening.entered && !state.opening.live
  return id === "directories" ? !state.directories : false
}
