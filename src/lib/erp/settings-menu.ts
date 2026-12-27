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
