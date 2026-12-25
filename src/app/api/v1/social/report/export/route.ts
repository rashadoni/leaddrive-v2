import { NextRequest, NextResponse } from "next/server"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"
import { cardViewer } from "@/lib/person-card/viewer"
import { checkRateLimit } from "@/lib/rate-limit"
import { POSTS_IN_PDF, clockText, periodText } from "@/lib/social/report/model"
import { reportPdf } from "@/lib/social/report/pdf"
import { readReportAsk } from "@/lib/social/report/request"
import { loadReport } from "@/lib/social/report/store"
import { localeOf, reportTitle, reportWords } from "@/lib/social/report/words"
import { withRlsAuth } from "@/lib/with-rls"

export const runtime = "nodejs"

/** The same sheet as a file: a PDF to hand over, or every post of the period in Excel. */
export const GET = withRlsAuth("social", "read", async (req: NextRequest, auth) => {
  const ask = readReportAsk(req.nextUrl.searchParams)
  const format = req.nextUrl.searchParams.get("format")
  if (!ask || (format !== "pdf" && format !== "xlsx")) return NextResponse.json({ error: "Invalid query", code: "INVALID" }, { status: 400 })
  if (!checkRateLimit(`social-report-file:${auth.orgId}:${auth.userId}`, { maxRequests: 20, windowMs: 60_000 })) return NextResponse.json({ error: "Too many files", code: "RATE_LIMITED" }, { status: 429 })
  const viewer = await cardViewer(auth)
  const words = await reportWords(localeOf(req.nextUrl.searchParams.get("locale")))
  const xlsx = format === "xlsx"
  const found = await loadReport(auth.orgId, { ...ask, posts: xlsx ? 12_000 : POSTS_IN_PDF, every: xlsx }, { mayLegal: viewer.can("social-legal") })
  if (!found) return NextResponse.json({ error: "No such brand", code: "NOT_FOUND" }, { status: 404 })
  const { report } = found
  const name = `${reportTitle(report, words).slice(0, 60)} ${report.first} - ${report.last}`
  if (!xlsx) return new NextResponse(Buffer.from(reportPdf(report, words)), { headers: pdfResponseHeaders(`${name}.pdf`, true) })

  const { t } = words
  const book = buildXlsxWorkbook([
    { name: t("excel.figures"), headers: [reportTitle(report, words), periodText(report)], rows: [
      [t("excel.total"), report.total], ...(["bad", "neu", "good"] as const).map((tone) => [words.tone(tone), report.tones[tone]]),
      [t("excel.decided"), report.decided], [t("excel.waiting"), report.waiting], [],
      [t("where"), t("excel.total")], ...report.places.filter((place) => place.total).map((place) => [words.place(place.place), place.total]),
      ...(report.silent.length ? [[], [t("silent", { places: report.silent.map(words.place).join(", ") })]] : []),
    ] },
    { name: t("excel.posts"), headers: ["when", "brand", "place", "author", "tone", "text", "decision", "link"].map((key) => t(`excel.${key}`)), rows: report.posts.map((post) => [clockText(post.at, report.zone), post.brands.join(", "), words.place(post.place), post.author ?? "", words.tone(post.tone), post.text.slice(0, 32_000), post.tone === "bad" || post.decision ? words.decision(post.decision) : "", post.url ?? ""]) },
  ])
  return new NextResponse(Buffer.from(await book.xlsx.writeBuffer()), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": contentDispositionAttachment(`${name}.xlsx`), "Cache-Control": "private, no-store" } })
})
