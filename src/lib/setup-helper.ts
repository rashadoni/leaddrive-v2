/**
 * «Помощник настройки» (owner 2026-12-21: «мастер шагов только при желании»; mock `docs/mockups/menu-setup-davinci` —
 * «Давай»): a few short steps that set up what a module prints and sends — the company's own details, how ƏDV stands in
 * an invoice, the bank account, the channels clients write to.
 *
 * It never opens by itself and closes nothing: the CRM works from the first minute. A company is invited only when one
 * of its modules has something to set up; a company with the CRM alone is not invited at all.
 *
 * A step has no storage of its own. It writes where the settings already write (`settings.invoice`, «Kanallar», «Почта
 * компании»), and it is done when the thing is there — wherever it was set up. What a person put off («later», «do not
 * show», a skipped step) is remembered in their browser: it is their view of the invitation, not a fact of the company.
 *
 * Pure: the route, the invitation and the page all read this.
 */
import type { ModuleId } from "@/lib/modules"

export const SETUP_STEPS = ["company", "tax", "bank", "channels"] as const
export type SetupStepId = (typeof SETUP_STEPS)[number]

/** How ƏDV stands in an invoice. The word is kept so that the step shows the choice back; what it changes is the rate. */
export const TAX_REGIMES = ["simplified", "vat", "no_vat"] as const
export type TaxRegime = (typeof TAX_REGIMES)[number]
export const VAT_RATE = 0.18
export const regimeRate = (regime: TaxRegime): number => (regime === "vat" ? VAT_RATE : 0)

type Has = (module: ModuleId) => boolean

/** The steps a company's modules call for, in the order they are walked. */
export function setupStepsFor(has: Has): SetupStepId[] {
  const steps: SetupStepId[] = []
  const prints = has("finance") || has("contracts")
  if (prints) steps.push("company")
  if (has("finance")) steps.push("tax")
  if (prints) steps.push("bank")
  if (has("omnichannel")) steps.push("channels")
  return steps
}

/** The module's own screen the invitation stands on — one place, not every page. */
export type SetupHome = "finance" | "contracts" | "channels"
export function setupHomeFor(has: Has): SetupHome | null {
  if (has("finance")) return "finance"
  if (has("contracts")) return "contracts"
  return has("omnichannel") ? "channels" : null
}
export const SETUP_HOME_PATH: Record<SetupHome, string> = { finance: "/finance", contracts: "/contracts", channels: "/settings/channels" }
export const SETUP_HELPER_PATH = "/settings/setup-helper"

/** What the company has now, as the settings hold it. */
export interface SetupFacts {
  company: { name: string; voen: string; address: string; director: string }
  tax: { regime: TaxRegime | null; rate: number | null }
  bank: { bankName: string; account: string; others: number }
  channels: { whatsapp: number; mail: "none" | "pending" | "failed" | "live"; mailDomain: string | null }
}

export function setupStepDone(step: SetupStepId, facts: SetupFacts): boolean {
  switch (step) {
    case "company":
      return facts.company.name.trim() !== "" && /^\d{10}$/.test(facts.company.voen.trim())
    case "tax":
      // A rate set on «Настройки → Счета» long ago is the same decision, made without the helper.
      return facts.tax.regime !== null || facts.tax.rate !== null
    case "bank":
      return facts.bank.account.trim() !== "" || facts.bank.others > 0
    case "channels":
      return facts.channels.whatsapp > 0 || facts.channels.mail === "live"
  }
}

/** The regime the step shows as chosen: the kept word, else what the rate alone says. */
export function shownRegime(tax: SetupFacts["tax"]): TaxRegime | null {
  if (tax.regime) return tax.regime
  if (tax.rate === null) return null
  return tax.rate > 0 ? "vat" : "no_vat"
}

export interface SetupStepState { id: SetupStepId; done: boolean }
export interface SetupHelperData {
  home: SetupHome
  steps: SetupStepState[]
  facts: SetupFacts
}

/** What one person put off in their browser. */
export interface SetupPreference {
  /** `later` — the narrow line instead of the invitation; `hidden` — nothing, the page in «Settings» only. */
  view: "invite" | "later" | "hidden"
  skipped: SetupStepId[]
}
export const NO_PREFERENCE: SetupPreference = { view: "invite", skipped: [] }
export const setupPreferenceKey = (orgId: string) => `ld-setup-helper:${orgId}`

export function readSetupPreference(raw: string | null): SetupPreference {
  if (!raw) return NO_PREFERENCE
  try {
    const stored = JSON.parse(raw) as { view?: unknown; skipped?: unknown }
    const view = stored.view === "later" || stored.view === "hidden" ? stored.view : "invite"
    const skipped = Array.isArray(stored.skipped) ? SETUP_STEPS.filter((step) => (stored.skipped as unknown[]).includes(step)) : []
    return { view, skipped }
  } catch {
    return NO_PREFERENCE
  }
}

/** The step that waits: the first that is neither done nor put off. Null — nothing waits, the page closes the round. */
export function nextSetupStep(steps: readonly SetupStepState[], skipped: readonly SetupStepId[]): SetupStepId | null {
  return steps.find((step) => !step.done && !skipped.includes(step.id))?.id ?? null
}

/** An Azerbaijani account as a person types it, without the spaces: `AZ21 NABZ …` → `AZ21NABZ…`. */
export const typedAccount = (raw: string): string => raw.replace(/\s+/g, "").toUpperCase()
