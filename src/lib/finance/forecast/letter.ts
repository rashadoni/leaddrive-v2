/**
 * «Həftəlik pul hesabatı» as a letter (docs/mockups/owner-money): one drawing for the mail and for the preview, from the
 * same facts as the screen. For mail programs: tables and inline styles only.
 */
import { createTranslator } from "next-intl"
import { sumText, dayText } from "@/lib/finance/forecast/letter-text"
import { APP_URL } from "@/lib/domains"
import type { Locale } from "@/i18n/routing"
import type { ExpenseFinding } from "@/lib/finance/bank-statement/expenses"
import { forecastOf, isStale, stepsFor, type ForecastFacts } from "./weeks"

/** Monday, from eight. */
export const LETTER_HOUR = 8

export type LetterWords = (key: string, values?: Record<string, string | number>) => string
export async function letterWords(locale: Locale): Promise<LetterWords> {
  const messages = (await import(`../../../../messages/${locale}.json`)).default
  return createTranslator({ locale, messages, namespace: "cashForecast" }) as unknown as LetterWords
}

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const INK = "#1c1815", MUTED = "#6a625b", LINE = "#e6e2de", ACCENT = "#c8450c"
const COLOUR = { short: "#d23b2a", low: "#f0a83a", enough: "#4fb383" }

/** null — no statement: there is nothing to write about yet. */
export function moneyLetter(facts: ForecastFacts, company: string, t: LetterWords, locale: Locale, look: readonly ExpenseFinding[] = []): { subject: string; html: string; text: string } | null {
  const forecast = forecastOf(facts)
  if (!forecast) return null
  const money = (amount: number) => sumText(amount, facts.currency, locale)
  const day = (value: string) => dayText(value, locale)
  const lowest = forecast.weeks[forecast.lowest]
  const week = lowest.from === lowest.to ? day(lowest.from) : t("weekSpan", { from: day(lowest.from), to: day(lowest.to) })
  const subject = t("letter.subject", { day: day(facts.today) })
  const lead = t(`letter.${forecast.state}`, { week, sum: money(Math.abs(lowest.end)) })
  const double = look.find((one) => one.kind === "double")
  const debts = facts.debts.reduce((sum, debt) => sum + debt.amount, 0)
  const rows: { colour: string; name: string; note: string; value: string }[] = [
    { colour: COLOUR.enough, name: t("hero.now"), note: facts.on ? t("hero.statement", { day: day(facts.on) }) : "", value: money(facts.cash!) },
    ...(facts.debts.length > 0 ? [{ colour: ACCENT, name: t("letter.owed"), note: t("letter.owedNote", { count: facts.debts.length, days: Math.max(...facts.debts.map((debt) => debt.days)) }), value: money(debts) }] : []),
    ...(facts.late.count > 0 ? [{ colour: COLOUR.short, name: t("letter.late"), note: t("letter.lateNote", { count: facts.late.count }), value: money(facts.late.amount) }] : []),
    ...(look.length > 0 ? [{ colour: COLOUR.low, name: t("letter.look"), note: double ? t("letter.lookDouble") : t("letter.lookNote"), value: String(look.length) }] : []),
  ]
  const todo = [
    ...(isStale(facts) ? [t("letter.stale", { day: day(facts.on!) })] : []),
    ...stepsFor(facts).map((step) => (step.kind === "collect"
      ? t("letter.collect", { who: step.who ?? step.what ?? "", sum: money(step.amount), days: step.days ?? 0 })
      : t("letter.move", { who: step.who ?? step.what ?? "", sum: money(step.amount), day: day(step.from!) }))),
    ...(double ? [t("letter.double", { who: double.name, sum: sumText(double.amount, double.currency, locale) })] : []),
  ]
  const url = `${APP_URL}/finance/forecast`
  const high = Math.max(1, ...forecast.weeks.map((one) => Math.abs(one.end)))
  const bars = forecast.weeks.map((one) => {
    const state = one.end < 0 ? "short" : one.end < facts.reserve ? "low" : "enough"
    return `<td valign="bottom" style="padding:0 2px;height:64px;"><div style="height:${Math.max(4, Math.round((Math.abs(one.end) / high) * 60))}px;background:${COLOUR[state]};border-radius:3px;font-size:0;line-height:0;">&nbsp;</div></td>`
  }).join("")
  const html = `<!doctype html><html translate="no"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f0ee;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f0ee;"><tr><td align="center" style="padding:12px 4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;"><tr><td style="padding:24px 20px;">
<p style="margin:0;font-size:14px;color:${MUTED};">${esc(company)}, ${esc(day(facts.today))}</p>
<h1 style="margin:4px 0 14px;font-size:23px;color:${INK};">${esc(t("letter.title"))}</h1>
<p style="margin:0 0 16px;font-size:17px;line-height:1.45;font-weight:bold;color:${INK};">${esc(lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>${bars}</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:4px;"><tr><td style="font-size:12px;color:${MUTED};">${esc(day(forecast.weeks[0].from))}</td><td align="right" style="font-size:12px;color:${MUTED};">${esc(day(forecast.weeks[12].to))}</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;">${rows.map((row) => `<tr><td width="20" valign="top" style="padding:14px 0 10px;border-top:1px solid ${LINE};"><div style="width:10px;height:10px;border-radius:5px;background:${row.colour};font-size:0;">&nbsp;</div></td><td style="padding:10px 8px 10px 0;border-top:1px solid ${LINE};font-size:15px;color:${INK};"><b>${esc(row.name)}</b><div style="font-size:13px;color:${MUTED};">${esc(row.note)}</div></td><td align="right" style="padding:10px 0;border-top:1px solid ${LINE};font-size:17px;font-weight:bold;color:${INK};white-space:nowrap;">${esc(row.value)}</td></tr>`).join("")}</table>
${todo.length === 0 ? "" : `<h2 style="margin:20px 0 6px;font-size:16px;color:${INK};">${esc(t("letter.decide"))}</h2><ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.6;color:${INK};">${todo.map((line) => `<li>${esc(line)}</li>`).join("")}</ol>`}
<p style="margin:22px 0 0;"><a href="${esc(url)}" style="display:inline-block;background:${ACCENT};color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:13px 20px;border-radius:10px;">${esc(t("letter.open"))}</a></p>
</td></tr></table></td></tr></table></body></html>`
  const text = [t("letter.title"), `${company}, ${day(facts.today)}`, "", lead, "", ...rows.map((row) => `${row.name}: ${row.value} (${row.note})`), ...(todo.length ? ["", t("letter.decide"), ...todo.map((line, index) => `${index + 1}. ${line}`)] : []), "", url].join("\n")
  return { subject, html, text }
}
