/**
 * The answer a person gave to the same movement before (owner 2026-12-27: «CRM запомнит ваш ответ»). The bank takes its
 * fee every month and nobody should say every month what it is. It is offered, never written: the person presses «yes».
 *
 * The same movement is the same side, the same other party and the same words — without the numbers and the month's name,
 * which differ every time. When the last answers disagree, nothing is offered.
 */
import { partyWords } from "./match"
import type { OtherCategory } from "./sources"

export interface SaidLine {
  direction: string
  counterpartyName: string | null
  counterpartyTaxId: string | null
  counterpartyAccount: string | null
  purpose: string | null
}
export interface PastAnswer extends SaidLine { category: OtherCategory; bookedAt: string }

/** A month's name with its ending, in the three languages, already folded by `partyWords` («й» is «и» there). */
const MONTH = /^(?:(?:yanvar|fevral|mart|aprel|may|iyun|iyul|avqust|sentyabr|oktyabr|noyabr|dekabr)\p{L}{0,4}|(?:январ|феврал|март|апрел|ма[ия]|июн|июл|август|сентябр|октябр|ноябр|декабр)\p{L}{0,3}|january|february|march|april|june|july|august|september|october|november|december)$/u
const wordsOf = (text: string | null): string[] => [...new Set(partyWords(text ?? "").filter((word) => !/\d/.test(word) && !MONTH.test(word)))]
const compact = (text: string | null) => (text ?? "").replace(/[\s-]/g, "").toUpperCase()

/** Known by its VÖEN, else by its account, else by its name. A bank that names nobody (its own fee) is known by silence. */
function sameParty(a: SaidLine, b: SaidLine): boolean {
  if (a.counterpartyTaxId && b.counterpartyTaxId) return a.counterpartyTaxId === b.counterpartyTaxId
  if (a.counterpartyAccount && b.counterpartyAccount) return compact(a.counterpartyAccount) === compact(b.counterpartyAccount)
  return partyWords(a.counterpartyName ?? "").join(" ") === partyWords(b.counterpartyName ?? "").join(" ")
}

function sameWords(a: string[], b: string[]): boolean {
  if (a.length === 0 && b.length === 0) return true
  const shared = a.filter((word) => b.includes(word)).length
  return shared / new Set([...a, ...b]).size >= 0.5
}

/** `past` — the newest answer first. */
export function rememberedAnswer(line: SaidLine, past: readonly PastAnswer[]): { category: OtherCategory; on: string } | null {
  const words = wordsOf(line.purpose)
  const named = !!(line.counterpartyTaxId || line.counterpartyAccount || line.counterpartyName)
  // Neither who nor what for: nothing to know it by.
  if (!named && words.length === 0) return null
  const same = past.filter((one) => one.direction === line.direction && sameParty(line, one) && sameWords(words, wordsOf(one.purpose))).slice(0, 3)
  if (same.length === 0 || same.some((one) => one.category !== same[0].category)) return null
  return { category: same[0].category, on: same[0].bookedAt }
}
