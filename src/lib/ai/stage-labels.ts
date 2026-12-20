import az from "../../../messages/az.json"
import en from "../../../messages/en.json"
import ru from "../../../messages/ru.json"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import type { ReplyLocale } from "./reply-language"

/**
 * A default deal stage as the board shows it (live check 2026-12-15): the board translates PROPOSAL to «Təklif» from the
 * `deals` dictionary (status-labels.ts, client-only), while the stage row keeps the English seed «Proposal». Da Vinci
 * names a stage the way the board does, and finds one named that way.
 */
const KEYS: Record<string, string> = {
  LEAD: "stageLead", QUALIFIED: "stageQualified", PROPOSAL: "stageProposal", NEGOTIATION: "stageNegotiation", WON: "stageWon", LOST: "stageLost",
}
const DICTS = { az, ru, en } as unknown as Record<ReplyLocale, { deals?: Record<string, string> }>

/** The board's label of a stage in a language; a custom stage keeps its own name. */
export function shownStage(name: string, displayName: string | null | undefined, locale: ReplyLocale): string {
  const key = KEYS[canonicalDealStage(name)]
  return (key && DICTS[locale]?.deals?.[key]) || displayName || name
}

/** The stored names a stage label of any language means: «Təklif», «Предложение», «Proposal» → PROPOSAL. */
export function stagesNamed(label: string): string[] {
  const folded = label.trim().toLocaleLowerCase("az")
  return Object.entries(KEYS).flatMap(([name, key]) =>
    (["az", "ru", "en"] as const).some((locale) => DICTS[locale]?.deals?.[key]?.toLocaleLowerCase("az") === folded) ? [name] : [])
}
