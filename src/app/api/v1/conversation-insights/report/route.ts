/**
 * The weekly report on calls (src/lib/call-quality/weekly-report.ts). A manager or an administrator, in person: the
 * letter holds every operator's marks.
 *
 * GET  /api/v1/conversation-insights/report?locale=  — the setting, who may get the letter, the next day, and the
 *      letter itself as it would arrive.
 * PUT  { enabled?, people? }  — only what was sent changes; `people: []` is «every manager and administrator».
 * POST ?locale=  — the letter, now, to the address of whoever pressed. No address is read from the request.
 */
import { NextResponse } from "next/server"
import { locales, type Locale } from "@/i18n/routing"
import { mayManageChecklist } from "@/lib/call-quality/checklist-store"
import { readWeeklyReportPage, saveWeeklyReport, sendReportToMe } from "@/lib/call-quality/weekly-report-run"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"

const SEND_RATE = { maxRequests: 5, windowMs: 10 * 60_000 }

function localeOf(url: string): Locale {
  const asked = new URL(url).searchParams.get("locale") ?? ""
  return (locales as readonly string[]).includes(asked) ? (asked as Locale) : "az"
}
const readerOf = (auth: { orgId: string; role: string; userId: string }) => ({ organizationId: auth.orgId, role: auth.role, userId: auth.userId })
const forbidden = () => NextResponse.json({ error: "The report is for managers", code: "REPORT_MANAGER_ONLY" }, { status: 403 })
const failed = (what: string, error: unknown) => {
  console.error(`[conversation-insights] weekly report ${what}`, error instanceof Error ? error.name : "unknown")
  return NextResponse.json({ error: "Internal server error" }, { status: 500 })
}

export const GET = withRlsAuth("voip", "read", async (req, auth) => {
  if (auth.principalType !== "session" || !mayManageChecklist(auth.role)) return forbidden()
  try {
    return NextResponse.json({ success: true, data: await readWeeklyReportPage({ ...readerOf(auth), locale: localeOf(req.url) }) })
  } catch (error) {
    return failed("not read", error)
  }
})

export const PUT = withRlsAuth("voip", "write", async (req, auth) => {
  if (auth.principalType !== "session" || !mayManageChecklist(auth.role)) return forbidden()
  try {
    const saved = await saveWeeklyReport({ ...readerOf(auth), body: await req.json().catch(() => null) })
    if (saved === "forbidden") return forbidden()
    if (saved !== "ok") return NextResponse.json({ error: "The report setting cannot be saved", code: `REPORT_${saved.toUpperCase()}` }, { status: 400 })
    return NextResponse.json({ success: true })
  } catch (error) {
    return failed("not saved", error)
  }
})

export const POST = withRlsAuth("voip", "write", async (req, auth) => {
  if (auth.principalType !== "session" || !mayManageChecklist(auth.role)) return forbidden()
  if (!checkRateLimit(`call-report-to-me:${auth.orgId}:${auth.userId}`, SEND_RATE)) {
    return NextResponse.json({ error: "Too many letters", code: "RATE_LIMITED" }, { status: 429 })
  }
  try {
    const sent = await sendReportToMe({ ...readerOf(auth), locale: localeOf(req.url) })
    if (sent === "forbidden") return forbidden()
    if (sent === "no_calls") return NextResponse.json({ error: "No calls to report", code: "REPORT_NO_CALLS" }, { status: 409 })
    if (sent === "mail_failed") return NextResponse.json({ error: "The letter was not sent", code: "REPORT_MAIL_FAILED" }, { status: 502 })
    return NextResponse.json({ success: true, data: sent })
  } catch (error) {
    return failed("not sent", error)
  }
})
