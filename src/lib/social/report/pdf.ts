/**
 * The sheet as a PDF to hand over. The owner put the first one beside the report it replaced (2026-12-26: «почему отчёт ты
 * сделал хуже?»): what he missed is what is drawn here — figures on cards, the tone in shares, day by day, the places as
 * bars, and each post on a card of its own with who wrote it and how many saw it.
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import type { FindingTone } from "@/lib/social/findings/model"
import { clockText, periodText, shortText, type SocialReport } from "./model"
import { reportLead, reportTitle, type ReportWords } from "./words"

type Colour = [number, number, number]
const INK: Colour = [38, 33, 29], MUTED: Colour = [100, 93, 86], LINE: Colour = [226, 220, 213], PAPER: Colour = [250, 248, 245], EMPTY: Colour = [236, 231, 225], WHITE: Colour = [255, 255, 255]
const BRAND: Colour = [234, 88, 12], LINK: Colour = [168, 62, 6]
const TONE: Record<FindingTone, Colour> = { bad: [190, 40, 32], neu: [128, 119, 110], good: [21, 128, 82] }
const NEUTRAL: Colour = [196, 187, 177]
const TONES = ["good", "neu", "bad"] as const

/** Posts are full of signs the font has no drawing for: styled letters become plain ones, pictures are left out. */
export const printable = (text: string): string => text.normalize("NFKC").replace(/[\p{Extended_Pictographic}\u200b-\u200f\u2028-\u202e\ufe0e\ufe0f\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}]/gu, "").replace(/[\u{10000}-\u{10ffff}]/gu, "").replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?;:])/g, "$1").trim()
/** «12 400»: read the same in the three languages. */
const figure = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, " ")

export function reportPdf(report: SocialReport, words: ReportWords, now = new Date()): Uint8Array {
  const { t } = words
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const sheet = doc.internal.pageSize.getWidth(), margin = 14, width = sheet - margin * 2, bottom = doc.internal.pageSize.getHeight() - 17
  const title = printable(reportTitle(report, words))
  let y = 0

  const look = (size: number, colour: Colour, bold = false) => { doc.setFont(FONT, bold ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(...colour) }
  const wrap = (text: string, size: number, bold = false, most = width) => { look(size, INK, bold); return doc.splitTextToSize(printable(text), most) as string[] }
  const say = (lines: string[], x: number, size: number, colour: Colour, bold = false) => { look(size, colour, bold); for (const line of lines) { doc.text(line, x, y); y += size * 0.48 } }
  const fill = (colour: Colour, x: number, top: number, w: number, h: number, round = 0) => { if (w <= 0 || h <= 0) return; doc.setFillColor(...colour); if (round) doc.roundedRect(x, top, w, h, Math.min(round, w / 2, h / 2), Math.min(round, w / 2, h / 2), "F"); else doc.rect(x, top, w, h, "F") }
  const page = () => {
    doc.addPage(); fill(BRAND, 0, 0, sheet, 5)
    look(9, INK, true); doc.text(t("product"), margin, 12)
    look(9, MUTED); doc.text((doc.splitTextToSize(`${title}, ${periodText(report)}`, width * 0.6) as string[])[0], margin + width, 12, { align: "right" })
    y = 19
  }
  const room = (height: number) => { if (y + height > bottom) page() }
  /** A heading never stays alone at the foot of a page: `next` is the height of what it opens. */
  const heading = (text: string, next: number, about?: string) => {
    room(13 + next); y += 7
    fill(BRAND, margin, y - 4.4, 1.6, 5.6, 0.8); look(12.5, INK, true); doc.text(text, margin + 4.5, y)
    if (about) { const at = margin + 4.5 + doc.getTextWidth(text) + 4; look(8.5, MUTED); doc.text(about, at, y) }
    y += 5
  }

  fill(BRAND, 0, 0, sheet, 9)
  y = 20; look(19, INK, true); doc.text(t("product"), margin, y); y += 7.5
  say(wrap(t("brandLine", { name: title }), 10), margin, 10, MUTED)
  say([t("periodLine", { period: periodText(report) }), t("made", { when: clockText(now, report.zone) })], margin, 10, MUTED)
  y += 3.5; say(wrap(reportLead(report, words), 11.5), margin, 11.5, INK)

  y += 1
  const cards: Array<[string, number, Colour]> = [[t("total"), report.total, BRAND], ...(["bad", "neu", "good"] as const).map((tone): [string, number, Colour] => [words.tone(tone), report.tones[tone], TONE[tone]])]
  if (report.reactions) cards.push([t("reactions"), report.reactions, LINK])
  if (report.views) cards.push([t("views"), report.views, LINK])
  const across = cards.length > 4 ? cards.length : 4, gap = 3, wide = (width - gap * (across - 1)) / across
  cards.forEach(([name, n, colour], index) => {
    const x = margin + index * (wide + gap)
    fill(PAPER, x, y, wide, 21, 2); doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.roundedRect(x, y, wide, 21, 2, 2, "S"); fill(colour, x, y, wide, 1.6, 0.8)
    let size = 19; look(size, INK, true); while (doc.getTextWidth(figure(n)) > wide - 6 && size > 9) look(size -= 1, INK, true)
    doc.text(figure(n), x + 3, y + 11.5)
    size = 8.5; look(size, MUTED); while (doc.getTextWidth(name) > wide - 5 && size > 6) look(size -= 0.5, MUTED)
    doc.text(name, x + 3, y + 17.3)
  })
  y += 24

  if (report.total) {
    heading(t("mood"), 14)
    let x = margin
    for (const tone of TONES) {
      const part = width * report.tones[tone] / report.total; if (!part) continue
      fill(TONE[tone], x, y - 1, part, 7); look(9, WHITE, true)
      const share = `${Math.round(100 * report.tones[tone] / report.total)}%`
      if (doc.getTextWidth(share) < part - 2) doc.text(share, x + part / 2, y + 3.7, { align: "center" })
      x += part
    }
    y += 11; x = margin
    for (const tone of TONES) { fill(TONE[tone], x, y - 2.6, 3, 3, 1.5); const text = `${words.tone(tone)} ${report.tones[tone]}`; look(9, INK); doc.text(text, x + 4.5, y); x += doc.getTextWidth(text) + 13 }
    y += 2

    heading(t("days"), 40, t("daysAbout"))
    const tall = 26, most = Math.max(...report.byDay.map((day) => day.total), 1), each = width / report.byDay.length, bar = Math.min(each * 0.62, 14), foot = y + 3 + tall
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(margin, foot, margin + width, foot)
    const every = Math.ceil(report.byDay.length / 15)
    report.byDay.forEach((day, index) => {
      const middle = margin + each * (index + 0.5), high = tall * day.total / most, low = tall * day.bad / most
      fill(NEUTRAL, middle - bar / 2, foot - high, bar, high - low); fill(TONE.bad, middle - bar / 2, foot - low, bar, low)
      if (day.total) { look(8, INK, true); doc.text(String(day.total), middle, foot - high - 1.3, { align: "center" }) }
      if ((report.byDay.length - 1 - index) % every === 0) { look(7.5, MUTED); doc.text(day.day.slice(5).split("-").reverse().join("."), middle, foot + 4, { align: "center" }) }
    })
    y = foot + 6
  }

  const written = report.places.filter((place) => place.total > 0).sort((a, b) => b.total - a.total)
  const silent = report.silent.length ? wrap(t("silent", { places: report.silent.map(words.place).join(", ") }), 9) : []
  heading(t("where"), written.length * 6.5 + silent.length * 4.5, written.some((place) => place.bad) ? t("placesAbout") : undefined)
  y += 1
  if (!written.length) say([t("nowhere")], margin, 10, INK)
  for (const place of written) {
    const from = margin + 34, long = width - 34 - 36, full = long * place.total / written[0].total
    look(9.5, INK); doc.text(words.place(place.place), margin, y + 1)
    fill(EMPTY, from, y - 2.2, long, 4, 1); fill(NEUTRAL, from, y - 2.2, full, 4, 1); fill(TONE.bad, from, y - 2.2, full * place.bad / place.total, 4, 1)
    look(9.5, INK, true); const n = figure(place.total); doc.text(n, from + long + 3, y + 1)
    if (place.bad) { const at = from + long + 3 + Math.max(doc.getTextWidth(n), 6) + 2; look(8.5, TONE.bad); doc.text(t("badOf", { bad: place.bad }), at, y + 1) }
    y += 6.5
  }
  if (silent.length) { y += 1; say(silent, margin, 9, MUTED) }

  heading(t("did"), 7); y += 1
  say(wrap(report.tones.bad ? t("didAbout", { done: report.decided, waiting: report.waiting }) : t("didNone"), 10.5), margin, 10.5, INK)

  if (report.posts.length) {
    const inner = width - 11
    report.posts.forEach((post, index) => {
      const when = clockText(post.at, report.zone)
      const head = wrap(`${index + 1}. ${words.place(post.place)}, ${post.found ? t("found", { when }) : when}`, 9.5, true, inner)
      const who = wrap([post.author, post.handle && `@${post.handle}`, ...(report.brand ? [] : post.brands)].filter(Boolean).join(" · "), 9, false, inner).filter(Boolean)
      const body = wrap(shortText(post.text, 420), 9.5, false, inner)
      const facts = [post.views ? `${t("views")}: ${figure(post.views)}` : "", post.reactions ? `${t("reactions")}: ${figure(post.reactions)}` : "", post.alike + post.reprints ? t("alike", { n: post.alike + post.reprints }) : ""].filter(Boolean).join("   ")
      const tall = 6 + head.length * 4.56 + who.length * 4.32 + 1.5 + body.length * 4.56 + (facts ? 5 : 0) + 6
      if (!index) heading(t("attention"), tall)
      else room(tall)
      const top = y
      fill(PAPER, margin, top, width, tall, 2); doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.roundedRect(margin, top, width, tall, 2, 2, "S"); fill(TONE[post.tone], margin, top, 1.8, tall, 0.9)
      const x = margin + 6
      y = top + 6; say(head, x, 9.5, INK, true); say(who, x, 9, MUTED); y += 1.5; say(body, x, 9.5, INK)
      if (facts) { y += 0.6; look(8.5, MUTED); doc.text(facts, x, y); y += 4.4 }
      y += 0.8
      const said = words.decision(post.decision)
      look(9, post.decision ? TONE.good : TONE.bad, true); doc.text(said, x, y)
      if (post.url) { const link = t("link"), at = x + doc.getTextWidth(said) + 6; look(9, LINK, true); doc.textWithLink(link, at, y, { url: post.url }); doc.setDrawColor(...LINK); doc.line(at, y + 0.8, at + doc.getTextWidth(link), y + 0.8) }
      y = top + tall + 3
    })
    const more = report.tones.bad - report.posts.reduce((sum, post) => sum + 1 + post.alike, 0)
    if (more > 0) { room(8); y += 3; say(wrap(t("moreInFiles", { n: more }), 9.5), margin, 9.5, MUTED) }
  }
  if (report.capped) { room(8); y += 2; say(wrap(t("capped"), 9), margin, 9, MUTED) }

  const pages = doc.getNumberOfPages()
  for (let at = 1; at <= pages; at += 1) { doc.setPage(at); doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(margin, bottom + 4, margin + width, bottom + 4); look(8, MUTED); doc.text(`${at} / ${pages}`, margin + width, bottom + 9, { align: "right" }) }
  return new Uint8Array(doc.output("arraybuffer"))
}
