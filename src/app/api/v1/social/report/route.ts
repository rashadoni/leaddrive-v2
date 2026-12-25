import { NextRequest, NextResponse } from "next/server"
import { cardViewer } from "@/lib/person-card/viewer"
import { POSTS_ON_SCREEN } from "@/lib/social/report/model"
import { readReportMail } from "@/lib/social/report/mail"
import { readReportAsk } from "@/lib/social/report/request"
import { loadReport } from "@/lib/social/report/store"
import { withRlsAuth } from "@/lib/with-rls"

/** «Hesabat»: the sheet of a period; whoever runs the section is shown the weekly letter's setting too. */
export const GET = withRlsAuth("social", "read", async (req: NextRequest, auth) => {
  const ask = readReportAsk(req.nextUrl.searchParams)
  if (!ask) return NextResponse.json({ error: "Invalid query", code: "INVALID" }, { status: 400 })
  const viewer = await cardViewer(auth)
  const found = await loadReport(auth.orgId, { ...ask, posts: POSTS_ON_SCREEN }, { mayLegal: viewer.can("social-legal") })
  if (!found) return NextResponse.json({ error: "No such brand", code: "NOT_FOUND" }, { status: 404 })
  const runs = auth.principalType === "session" && viewer.can("social", "write")
  return NextResponse.json({ success: true, data: { ...found, mail: runs ? await readReportMail(auth.orgId) : null } })
})
