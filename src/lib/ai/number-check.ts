/**
 * A number in Da Vinci's answer that the CRM did not give is marked «не проверено» (owner 2026-12-15,
 * «Да, по рекомендациям», step 4). The model counts nothing itself: every figure comes from a tool, so a figure in
 * the answer that no tool result of this turn carries — a sum the model added up, a rounded guess, a number from
 * nowhere — is told to the reader as unchecked, not silently believed.
 *
 * What is not a figure: link targets, clock times, phone numbers, the numbers of the question itself, list markers and table row numbers, and (when the
 * model read nothing) single digits of ordinary prose. A number written «1 250,50», «1,250.50» or «1.250» is read
 * every way it could mean; it is checked when any of them is in the evidence, rounded as an answer rounds.
 */
import type { ReplyLocale } from "./reply-language"

const NUMBER = /(?<![\p{L}\d])\d{1,3}(?:[   .,]\d{3})+(?:[.,]\d+)?(?![\p{L}\d])|(?<![\p{L}\d])\d+(?:[.,]\d+)?(?![\p{L}\d])/gu

/** Every value a written number may be. */
export function readingsOf(token: string): number[] {
  const plain = token.replace(/[   ]/g, "")
  const out = new Set<number>()
  const sep = plain.match(/[.,]/g) ?? []
  if (sep.length === 0) out.add(Number(plain))
  else {
    const last = Math.max(plain.lastIndexOf("."), plain.lastIndexOf(","))
    // The last separator as the decimal point, the others as thousands…
    out.add(Number(`${plain.slice(0, last).replace(/[.,]/g, "")}.${plain.slice(last + 1)}`))
    // …or every separator as thousands («1.250» in az/ru, «1,250» in en).
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(plain)) out.add(Number(plain.replace(/[.,]/g, "")))
  }
  return [...out].filter(Number.isFinite)
}

function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((match) => match[0])
}

/** Every number in the tool results, ISO dates and codes split into their parts. */
export function evidenceValues(evidence: readonly string[]): number[] {
  const values = new Set<number>()
  for (const text of evidence) for (const match of text.matchAll(/\d+(?:\.\d+)?/g)) values.add(Number(match[0]))
  return [...values]
}

const close = (value: number, known: number) =>
  Math.abs(value - known) < 0.005
  || (Number.isInteger(value) && Math.round(known) === value)
  || Math.round(known * 10) / 10 === value

export function uncheckedNumbers(reply: string, evidence: readonly string[], question: string, earlier = ""): string[] {
  const known = evidenceValues(earlier ? [...evidence, earlier] : evidence)
  const asked = new Set(numbersIn(question).flatMap(readingsOf))
  const readSomething = evidence.length > 0
  const prose = reply
    .replace(/\[[^\]]*\]\(\/[^)]*\)/g, " ") // a record's name: the CRM wrote it, and «02.2027 — … 24 yer» is not a figure
    .replace(/\]\([^)]*\)/g, "]") // link targets
    .replace(/(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g, " ") // clock times
    .replace(/(?<![\p{L}\d])\+\d[\d \-()\u00a0]{5,}\d/gu, " ") // phone numbers: +994 50 123 45 67
    .replace(/(?<![\p{L}\d])\(?0\d{2}\)?[ -]?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)/gu, " ") // 050 123 45 67
    .replace(/(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?!\d)/g, "$1 $2 $3") // 15.12.2026
    .replace(/(?<![\d.,])(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])(?!\d|[.,]\d)/g, "$1") // 16.12: the day; the month is a date's, not a figure
    .replace(/^\s*\d+[.)]\s/gm, " ") // list markers
    .replace(/^(\s*\|\s*)\d+(\s*\|)/gm, "$1$2") // the row number of a table
  const unchecked: string[] = []
  for (const token of numbersIn(prose)) {
    const readings = readingsOf(token)
    if (readings.some((value) => asked.has(value))) continue
    if (!readSomething && readings.every((value) => Number.isInteger(value) && value < 10)) continue
    if (readings.some((value) => known.some((k) => close(value, k)))) continue
    if (!unchecked.includes(token)) unchecked.push(token)
  }
  return unchecked
}

/**
 * The figures earlier answers of this conversation stood behind: a follow-up («and the three biggest?») may repeat
 * what the turn before read, and was marked unchecked for it (2026-12-21, on the demo organization). A figure an
 * earlier answer itself marked unchecked stays unchecked: its note line names it.
 */
export function earlierFigures(answers: readonly string[]): string {
  const out = new Set<number>()
  for (const text of answers) {
    const flagged: number[] = []
    const body = text.split("\n").filter((line) => {
      const note = /^⚠️[^:]*:\s*(.+?)\s—\s/u.exec(line.trim())
      if (note) flagged.push(...note[1].split(", ").flatMap((token) => readingsOf(token.trim())))
      return !note
    }).join("\n")
    for (const token of numbersIn(body)) for (const value of readingsOf(token)) if (!flagged.includes(value)) out.add(value)
  }
  return [...out].join(" ")
}

const NOTE: Record<ReplyLocale, (list: string) => string> = {
  az: (list) => `⚠️ Yoxlanılmayıb: ${list} — bu rəqəmlər oxuduğum CRM məlumatında yoxdur, özünüz yoxlayın.`,
  ru: (list) => `⚠️ Не проверено: ${list} — этих чисел нет в данных CRM, которые я прочитал; проверьте сами.`,
  en: (list) => `⚠️ Not checked: ${list} — these numbers are not in the CRM data I read; please check them yourself.`,
}

/** The answer with a line naming its unchecked numbers, if it has any. */
export function markUncheckedNumbers(reply: string, unchecked: readonly string[], locale: ReplyLocale): string {
  if (unchecked.length === 0) return reply
  return `${reply.trimEnd()}\n\n${NOTE[locale](unchecked.slice(0, 8).join(", "))}`
}
