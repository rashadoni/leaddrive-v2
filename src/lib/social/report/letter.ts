/** Monday's letter: the same sheet drawn for mail programs — tables and inline styles only. */
import { APP_URL } from "@/lib/domains"
import { POSTS_ON_SCREEN, clockText, periodText, shortText, type SocialReport } from "./model"
import { reportLead, reportTitle, type ReportWords } from "./words"

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const INK = "#26211d", MUTED = "#645d56", LINE = "#e2dcd5", ACCENT = "#a83e06"
const TONE = { bad: "#b3261e", neu: "#645d56", good: "#0f6b41" } as const
const heading = (text: string) => `<h2 style="margin:26px 0 8px;font-size:16px;color:${INK};">${esc(text)}</h2>`
const line = (text: string, colour = INK, size = 14) => `<p style="margin:0 0 6px;font-size:${size}px;line-height:1.5;color:${colour};">${esc(text)}</p>`

export function reportLetter(report: SocialReport, words: ReportWords, brandId: string | null): { subject: string; html: string; text: string } {
  const { t } = words
  const period = periodText(report), title = reportTitle(report, words), lead = reportLead(report, words)
  const subject = t("mail.subject", { brand: title, period })
  const open = `${APP_URL}/social-monitoring?${new URLSearchParams({ scope: "all", view: "reports", days: String(report.days), to: report.last, ...(brandId ? { subjectId: brandId } : {}) })}`
  const written = report.places.filter((place) => place.total > 0).map((place) => `${words.place(place.place)} ${place.total}`).join(" · ") || t("nowhere")
  const silent = report.silent.length ? t("silent", { places: report.silent.map(words.place).join(", ") }) : null
  const did = report.tones.bad ? t("didAbout", { done: report.decided, waiting: report.waiting }) : t("didNone")
  const posts = report.posts.slice(0, POSTS_ON_SCREEN).map((post) => ({ head: [post.author, words.place(post.place), post.found ? t("found", { when: clockText(post.at, report.zone) }) : clockText(post.at, report.zone)].filter(Boolean).join(", "), body: [shortText(post.text, 240), post.alike + post.reprints ? t("alike", { n: post.alike + post.reprints }) : ""].filter(Boolean).join(" · "), said: words.decision(post.decision), done: post.decision !== null, url: post.url }))
  const more = report.tones.bad - report.posts.slice(0, POSTS_ON_SCREEN).reduce((sum, post) => sum + 1 + post.alike, 0)

  const html = `<!doctype html><html translate="no"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f7f4f0;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f4f0;"><tr><td align="center" style="padding:12px 4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;"><tr><td style="padding:20px 16px;">
<p style="margin:0;font-size:13px;color:${MUTED};">${esc(`${t("sheet")}: ${period}`)}</p>
<h1 style="margin:4px 0 12px;font-size:22px;color:${INK};">${esc(title)}</h1>
${line(lead, INK, 15)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;"><tr>${(["bad", "neu", "good"] as const).map((tone) => `<td width="33%" valign="top" style="padding:10px 4px 10px 0;"><div style="font-size:28px;font-weight:bold;color:${TONE[tone]};">${report.tones[tone]}</div><div style="font-size:13px;color:${INK};">${esc(words.tone(tone))}</div></td>`).join("")}</tr></table>
${heading(t("where"))}${line(written)}${silent ? line(silent, MUTED, 13) : ""}
${heading(t("did"))}${line(did)}
${posts.length ? `${heading(t("attention"))}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${posts.map((post) => `<tr><td style="padding:10px 0;border-top:1px solid ${LINE};font-size:14px;line-height:1.5;color:${INK};"><b>${esc(post.head)}</b><br>${esc(post.body)}<br><b style="color:${post.done ? TONE.good : TONE.bad};">${esc(post.said)}</b>${post.url ? ` &nbsp;<a href="${esc(post.url)}" target="_blank" style="color:${ACCENT};font-weight:bold;">${esc(t("link"))}</a>` : ""}</td></tr>`).join("")}</table>${more > 0 ? line(t("moreInFiles", { n: more }), MUTED, 13) : ""}` : ""}
<p style="margin:26px 0 0;"><a href="${esc(open)}" target="_blank" style="display:inline-block;padding:12px 20px;background:${ACCENT};color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:bold;">${esc(t("mail.open"))}</a></p>
<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:${MUTED};">${esc(t("mail.footer"))}</p>
</td></tr></table></td></tr></table></body></html>`
  const text = [title, `${t("sheet")}: ${period}`, lead, (["bad", "neu", "good"] as const).map((tone) => `${words.tone(tone)}: ${report.tones[tone]}`).join("\n"), `${t("where")}: ${written}`, silent, did, posts.length ? `${t("attention")}\n${posts.map((post) => `${post.head}: ${post.body} (${post.said}) ${post.url ?? ""}`.trim()).join("\n\n")}` : null, `${t("mail.open")}: ${open}`, t("mail.footer")].filter(Boolean).join("\n\n")
  return { subject, html, text }
}
