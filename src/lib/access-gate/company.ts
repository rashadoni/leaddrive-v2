import { RegistryUnavailableError, lookupTaxpayer, normaliseVoen } from "@/lib/companies/az-taxpayer-registry"
import type { CompanyAnswer } from "./rules"

/**
 * Is there such a company, and does it work — asked of the tax registry by its VÖEN
 * (src/lib/companies/az-taxpayer-registry.ts, through the station in Baku).
 *
 * The form asks while the person types and the server asks again when the request arrives, so an
 * answer is kept for ten minutes in the process: the registry is a public site of somebody else's and
 * is asked once per company, not twice per form. «Did not answer» is not kept.
 */
const KEPT_MS = 10 * 60_000
const KEPT_MAX = 500

type Kept = Map<string, { at: number; answer: CompanyAnswer }>
const store = globalThis as typeof globalThis & { __companyGateAnswers?: Kept }
const kept: Kept = (store.__companyGateAnswers ??= new Map())

// «i» and «ı» have four written forms, and the `i` flag knows only two of them.
const word = (text: string) => text.replace(/[iı]/g, "[İIiı]").replace(/ə/g, "[Əə]").replace(/\s+/g, "\\s+")
const LEGAL_FORMS: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(word("məhdud məsuliyyətli cəmiyyəti"), "giu"), "MMC"],
  [new RegExp(word("açıq səhmdar cəmiyyəti"), "giu"), "ASC"],
  [new RegExp(word("qapalı səhmdar cəmiyyəti"), "giu"), "QSC"],
]

/** The registry writes the legal form in full; a letter's heading says «… MMC». At most 120 characters. */
export function shortCompanyName(name: string): string {
  return LEGAL_FORMS.reduce((text, [full, short]) => text.replace(full, short), name).replace(/\s+/g, " ").trim().slice(0, 120)
}

/** Answered from memory, without asking the registry: what a limit on lookups must not count. */
export function keptCompany(voen: string, now: number = Date.now()): CompanyAnswer | null {
  const found = kept.get(voen)
  return found && now - found.at < KEPT_MS ? found.answer : null
}

export async function checkCompany(raw: unknown, now: number = Date.now()): Promise<(CompanyAnswer & { voen: string }) | null> {
  const voen = normaliseVoen(raw)
  if (!voen) return null
  const known = keptCompany(voen, now)
  if (known) return { voen, ...known }
  let answer: CompanyAnswer
  try {
    const card = await lookupTaxpayer(voen)
    answer = !card ? { state: "missing", name: null } : { state: card.active === false ? "closed" : "active", name: shortCompanyName(card.name) }
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[access-gate] the tax registry did not answer:", error.message)
    return { voen, state: "unchecked", name: null }
  }
  if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value!)
  kept.set(voen, { at: now, answer })
  return { voen, ...answer }
}
