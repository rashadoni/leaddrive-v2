/** The sheet as a PDF to hand over: the figures first, then the unhappy posts with their links. */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { clockText, periodText, shortText, type SocialReport } from "./model"
import { reportLead, reportTitle, type ReportWords } from "./words"

type Colour = [number, number, number]
const INK: Colour = [38, 33, 29], MUTED: Colour = [100, 93, 86], LINE: Colour = [226, 220, 213]
const TONE: Record<"bad" | "neu" | "good", Colour> = { bad: [179, 38, 30], neu: [100, 93, 86], good: [15, 107, 65] }
const NEUTRAL: Colour = [185, 176, 166]
const LINK: Colour = [168, 62, 6]

/** Posts are full of signs the font has no drawing for: styled letters become plain ones, pictures are left out. */
export const printable = (text: string): string => text.normalize("NFKC").replace(/[\p{Extended_Pictographic}\u200b-\u200f\u2028-\u202e\ufe0e\ufe0f\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}]/gu, "").replace(/[\u{10000}-\u{10ffff}]/gu, "").replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?;:])/g, "$1").trim()

export function reportPdf(report: SocialReport, words: ReportWords): Uint8Array {
  const { t } = words
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const margin = 18, width = doc.internal.pageSize.getWidth() - margin * 2, bottom = doc.internal.pageSize.getHeight() - 20
  let y = 22

  const look = (size: number, colour: Colour, bold = false) => { doc.setFont(FONT, bold ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(...colour) }
  const step = (size: number) => size * 0.5
  const room = (height: number) => { if (y + height > bottom) { doc.addPage(); y = 22 } }
  const wrap = (text: string, size: number, colour: Colour, bold = false, most = width) => { look(size, colour, bold); return doc.splitTextToSize(printable(text), most) as string[] }
  const say = (text: string, size: number, colour: Colour, bold = false) => { for (const line of wrap(text, size, colour, bold)) { room(step(size)); look(size, colour, bold); doc.text(line, margin, y); y += step(size) } }
  /** A heading never stays alone at the foot of a page. */
  const heading = (text: string) => { y += 5; room(24); say(text, 13, INK, true); y += 1.5 }

  say(reportTitle(report, words), 20, INK, true); y += 1
  say(`${t("sheet")}: ${periodText(report)}`, 11, MUTED); y += 4
  say(reportLead(report, words), 12, INK); y += 5

  const box = width / 3
  ;(["bad", "neu", "good"] as const).forEach((tone, index) => {
    look(24, TONE[tone], true); doc.text(String(report.tones[tone]), margin + box * index, y + 5)
    look(10, INK); doc.text(words.tone(tone), margin + box * index, y + 11)
  })
  y += 16
  if (report.total) {
    let x = margin
    for (const tone of ["bad", "neu", "good"] as const) { const part = width * report.tones[tone] / report.total; if (part) { doc.setFillColor(...(tone === "neu" ? NEUTRAL : TONE[tone])); doc.rect(x, y, part, 3, "F"); x += part } }
    y += 6
  }

  heading(t("where"))
  const written = report.places.filter((place) => place.total > 0)
  say(written.length ? written.map((place) => `${words.place(place.place)} ${place.total}`).join(" · ") : t("nowhere"), 11, INK)
  if (report.silent.length) { y += 1.5; say(t("silent", { places: report.silent.map(words.place).join(", ") }), 10, MUTED) }

  heading(t("did"))
  say(report.tones.bad ? t("didAbout", { done: report.decided, waiting: report.waiting }) : t("didNone"), 11, INK)

  if (report.posts.length) {
    heading(t("attention"))
    for (const post of report.posts) {
      const lines = wrap(shortText(post.text, 420), 10, INK)
      const head = wrap([post.author, words.place(post.place), clockText(post.at, report.zone), ...(report.brand ? [] : [post.brands.join(", ")])].filter(Boolean).join(", "), 10, INK, true)
      room(Math.min((head.length + lines.length + 1) * 5 + 6, bottom - 22))
      doc.setDrawColor(...LINE); doc.line(margin, y - 3, margin + width, y - 3); y += 2
      for (const line of head) { look(10, INK, true); doc.text(line, margin, y); y += 5 }
      for (const line of lines) { room(5); look(10, INK); doc.text(line, margin, y); y += 5 }
      look(10, post.decision ? TONE.good : TONE.bad, true)
      const said = words.decision(post.decision)
      doc.text(said, margin, y)
      if (post.url) { const at = margin + doc.getTextWidth(said) + 6; look(10, LINK, true); doc.textWithLink(t("link"), at, y, { url: post.url }) }
      y += 8
    }
    const more = report.tones.bad - report.posts.length
    if (more > 0) say(t("moreInFiles", { n: more }), 10, MUTED)
  }
  if (report.capped) { y += 2; say(t("capped"), 10, MUTED) }

  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) { doc.setPage(page); look(8, MUTED); doc.text(`${page} / ${pages}`, margin + width, bottom + 9, { align: "right" }) }
  return new Uint8Array(doc.output("arraybuffer"))
}
