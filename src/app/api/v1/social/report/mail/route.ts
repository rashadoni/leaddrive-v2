import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { mailReportToMe, readReportMail, saveReportMail } from "@/lib/social/report/mail"
import { localeOf } from "@/lib/social/report/words"
import { withRlsAuth } from "@/lib/with-rls"

const personOnly = () => NextResponse.json({ error: "A person only", code: "SESSION_ONLY" }, { status: 403 })

/** { enabled?, people? } — only what was sent changes; `people: []` is «the managers and administrators». */
export const PUT = withRlsAuth("social", "write", async (req: NextRequest, auth) => {
  if (auth.principalType !== "session") return personOnly()
  const saved = await saveReportMail(auth.orgId, auth.userId, await req.json().catch(() => null))
  if (saved !== "ok") return NextResponse.json({ error: "The setting cannot be saved", code: saved.toUpperCase() }, { status: 400 })
  return NextResponse.json({ success: true, data: await readReportMail(auth.orgId) })
})

/** The letter now, to whoever pressed. No address is read from the request. */
export const POST = withRlsAuth("social", "write", async (req: NextRequest, auth) => {
  if (auth.principalType !== "session") return personOnly()
  if (!checkRateLimit(`social-report-to-me:${auth.orgId}:${auth.userId}`, { maxRequests: 5, windowMs: 600_000 })) return NextResponse.json({ error: "Too many letters", code: "RATE_LIMITED" }, { status: 429 })
  const sent = await mailReportToMe(auth.orgId, auth.userId, localeOf(req.nextUrl.searchParams.get("locale")))
  if (sent === "nothing") return NextResponse.json({ error: "Nothing was found that week", code: "NOTHING" }, { status: 409 })
  if (sent === "mail_failed") return NextResponse.json({ error: "The letter was not sent", code: "MAIL_FAILED" }, { status: 502 })
  return NextResponse.json({ success: true, data: sent })
})
