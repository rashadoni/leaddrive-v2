/**
 * The weekly report as a letter: one drawing for the mail and for the preview on the screen, so what a manager sees
 * before switching it on is what arrives. Drawn for mail programs — tables and inline styles only.
 *
 * No customer is named and nobody is quoted: a letter is forwarded and kept in mailboxes. A call is named by its time,
 * its operator and what was noticed; the words are behind the link, where the CRM checks who is reading.
 */
import { createTranslator } from "next-intl"
import { APP_URL } from "@/lib/domains"
import type { Locale } from "@/i18n/routing"
import { AI_OPERATOR, PERSON_MIN_CALLS, UNKNOWN_OPERATOR, type QuestionStat } from "./people"
import type { WeeklyReport } from "./weekly-report"

export type ReportWords = (key: string, values?: Record<string, string | number>) => string

export async function reportWords(locale: Locale): Promise<ReportWords> {
  const messages = (await import(`../../../messages/${locale}.json`)).default
  return createTranslator({ locale, messages, namespace: "slice2.callQuality" }) as unknown as ReportWords
}

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** «14.12 – 20.12.2026»: digits, the same in the three languages. */
export function weekText(week: { first: string; last: string }): string {
  const [, month, day] = week.first.split("-")
  const [year, lastMonth, lastDay] = week.last.split("-")
  return `${day}.${month} – ${lastDay}.${lastMonth}.${year}`
}

function clock(at: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""
  return `${get("day")}.${get("month")} ${get("hour")}:${get("minute")}`
}

const INK = "#1f2937", MUTED = "#6b7280", LINE = "#e5e7eb", TEAL = "#0f766e"
const cell = `padding:8px 6px;border-top:1px solid ${LINE};font-size:13px;color:${INK};`
const heading = (text: string) => `<h2 style="margin:28px 0 8px;font-size:16px;color:${INK};">${esc(text)}</h2>`

export function weeklyReportLetter(report: WeeklyReport, t: ReportWords): { subject: string; html: string; text: string } {
  const { tiles, before } = report
  const period = weekText(report.week)
  const subject = t("report.subject", { period })
  const operatorName = (row: { key: string; name: string | null }) =>
    row.key === AI_OPERATOR ? t("speakerAi") : row.key === UNKNOWN_OPERATOR ? t("people.unknown") : row.name?.trim() || t("people.noName")
  const question = (stat: QuestionStat) => (stat.readyKey ? t(`checklist.ready.${stat.readyKey}`) : stat.text)

  const lead = tiles.analysed === 0
    ? t("report.leadNotAnalysed", { readable: tiles.readable })
    : `${t("report.lead", { analysed: tiles.analysed })} ${tiles.attention > 0 ? t("report.leadAttention", { count: tiles.attention }) : t("report.leadCalm")}`

  const numbers: Array<{ label: string; value: number; was: number | null }> = [
    { label: t("tileLeftUpset"), value: tiles.leftUpset, was: before?.leftUpset ?? null },
    { label: t("tileSaved"), value: tiles.saved, was: before?.saved ?? null },
    { label: t("tileComplaint"), value: tiles.complaintIntent, was: before?.complaintIntent ?? null },
    { label: t("tileConduct"), value: tiles.operatorConduct, was: before?.operatorConduct ?? null },
  ]
  const was = (value: number | null) => (value === null ? "" : t("report.was", { count: value }))
  const moodTotal = report.moods.pleased + report.moods.neutral + report.moods.upset
  const moods = ([["moodPleased", report.moods.pleased, "#10b981"], ["moodNeutral", report.moods.neutral, "#94a3b8"], ["moodUpset", report.moods.upset, "#ef4444"]] as const)
    .map(([key, count, colour]) => ({ label: t(key), count, colour, share: moodTotal === 0 ? 0 : Math.round((count / moodTotal) * 100) }))
  const calls = report.calls.map((call) => ({
    when: clock(call.at, report.zone),
    who: call.ai ? t("speakerAi") : call.operator?.trim() || t("people.unknown"),
    what: t(`kindsShort.${call.kind}`),
    urgent: call.urgent,
    href: `${APP_URL}/voip/insights/${encodeURIComponent(call.id)}`,
  }))
  const more = tiles.attention - calls.length
  const mark = (row: { enough: boolean; share: number | null }) => (row.enough && row.share !== null ? `${row.share}%` : t("people.fewCalls"))
  const rows = report.operators.map((row) => ({ name: operatorName(row), calls: row.calls, mark: mark(row), upset: `${row.leftUpsetShare}%`, saved: row.saved, bold: false }))
  if (rows.length > 1) rows.push({ name: t("people.team"), calls: report.team.calls, mark: mark(report.team), upset: `${report.team.leftUpsetShare}%`, saved: report.team.saved, bold: true })
  const someFew = report.operators.some((row) => !row.enough)
  const lists = [
    { title: t("report.strengths"), stats: report.strengths, colour: "#059669" },
    { title: t("report.workOn"), stats: report.workOn, colour: "#b45309" },
  ].filter((list) => list.stats.length > 0)
  const openUrl = `${APP_URL}/voip/insights`

  const html = `<!doctype html><html translate="no"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;"><tr><td align="center" style="padding:12px 4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;"><tr><td style="padding:20px 16px;">
<p style="margin:0;font-size:13px;color:${TEAL};font-weight:bold;">${esc(period)}</p>
<h1 style="margin:4px 0 12px;font-size:22px;color:${INK};">${esc(t("report.title"))}</h1>
<p style="margin:0;font-size:15px;line-height:1.5;color:${INK};">${esc(lead)}</p>
${tiles.analysed === 0 ? "" : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;">
${[numbers.slice(0, 2), numbers.slice(2)].map((pair) => `<tr>${pair.map((item) => `<td width="50%" valign="top" style="padding:12px;border:1px solid ${LINE};"><div style="font-size:26px;font-weight:bold;color:${INK};">${item.value}</div><div style="font-size:13px;color:${INK};">${esc(item.label)}</div>${item.was === null ? "" : `<div style="font-size:12px;color:${MUTED};">${esc(was(item.was))}</div>`}</td>`).join("")}</tr>`).join("")}
</table>`}
${moodTotal === 0 ? "" : `${heading(t("report.moods"))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="height:12px;"><tr>${moods.filter((mood) => mood.count > 0).map((mood) => `<td width="${mood.share}%" style="height:12px;font-size:0;line-height:0;background:${mood.colour};">&nbsp;</td>`).join("")}</tr></table>
<p style="margin:8px 0 0;font-size:13px;color:${INK};">${moods.map((mood) => `<span style="color:${mood.colour};">&#9679;</span> ${esc(mood.label)}: <b>${mood.count}</b>`).join(" &nbsp; ")}</p>`}
${calls.length === 0 ? "" : `${heading(t("report.calls"))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${calls.map((call) => `<tr><td width="90" valign="top" style="${cell}white-space:nowrap;color:${MUTED};">${esc(call.when)}</td><td style="${cell}"><b style="color:${call.urgent ? "#b91c1c" : INK};">${esc(call.what)}</b><br><span style="color:${MUTED};">${esc(call.who)}</span> &nbsp;<a href="${esc(call.href)}" target="_blank" style="color:${TEAL};font-weight:bold;">${esc(t("openCall"))}</a></td></tr>`).join("")}</table>
${more > 0 ? `<p style="margin:8px 0 0;font-size:13px;color:${MUTED};">${esc(t("report.more", { count: more }))}</p>` : ""}`}
${rows.length === 0 ? "" : `${heading(t("tabPeople"))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${[t("people.colOperator"), t("people.colCalls"), t("people.colChecklist")].map((label, index) => `<th align="${index === 0 ? "left" : "right"}" valign="bottom" style="padding:6px;font-size:12px;font-weight:normal;color:${MUTED};">${esc(label)}</th>`).join("")}</tr>
${rows.map((row) => `<tr><td style="${cell}"><span style="font-weight:${row.bold ? "bold" : "normal"};">${esc(row.name)}</span><br><span style="font-size:12px;color:${MUTED};">${esc(t("people.colLeftUpset"))}: ${row.upset} &nbsp; ${esc(t("people.colSaved"))}: ${row.saved}</span></td>${[String(row.calls), row.mark].map((value) => `<td align="right" valign="top" style="${cell}${row.bold ? "font-weight:bold;" : ""}">${esc(value)}</td>`).join("")}</tr>`).join("")}</table>
${someFew ? `<p style="margin:8px 0 0;font-size:12px;color:${MUTED};">${esc(t("people.fewCallsHint", { need: PERSON_MIN_CALLS }))}</p>` : ""}`}
${lists.map((list) => `${heading(list.title)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${list.stats.map((stat) => `<tr><td style="${cell}">${esc(question(stat))}</td><td align="right" style="${cell}font-weight:bold;color:${list.colour};">${stat.share}%</td></tr>`).join("")}</table>`).join("")}
<p style="margin:28px 0 0;"><a href="${esc(openUrl)}" target="_blank" style="display:inline-block;padding:12px 20px;background:${TEAL};color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:bold;">${esc(t("report.open"))}</a></p>
<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:${MUTED};">${esc(t("report.footer"))}</p>
</td></tr></table></td></tr></table></body></html>`

  const text = [
    `${t("report.title")}, ${period}`,
    lead,
    ...(tiles.analysed === 0 ? [] : [numbers.map((item) => `${item.label}: ${item.value}${item.was === null ? "" : ` (${was(item.was)})`}`).join("\n")]),
    ...(moodTotal === 0 ? [] : [`${t("report.moods")}\n${moods.map((mood) => `${mood.label}: ${mood.count}`).join("\n")}`]),
    ...(calls.length === 0 ? [] : [`${t("report.calls")}\n${calls.map((call) => `${call.when}, ${call.what}, ${call.who}: ${call.href}`).join("\n")}${more > 0 ? `\n${t("report.more", { count: more })}` : ""}`]),
    ...(rows.length === 0 ? [] : [`${t("tabPeople")}\n${rows.map((row) => `${row.name}: ${t("people.colCalls")} ${row.calls}, ${t("people.colChecklist")} ${row.mark}, ${t("people.colLeftUpset")} ${row.upset}, ${t("people.colSaved")} ${row.saved}`).join("\n")}`]),
    ...lists.map((list) => `${list.title}\n${list.stats.map((stat) => `${question(stat)}: ${stat.share}%`).join("\n")}`),
    `${t("report.open")}: ${openUrl}`,
    t("report.footer"),
  ].join("\n\n")
  return { subject, html, text }
}
