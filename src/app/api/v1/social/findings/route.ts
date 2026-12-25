import { NextRequest, NextResponse } from "next/server"
import { cardViewer } from "@/lib/person-card/viewer"
import { findingAskSchema } from "@/lib/social/findings/ask"
import { loadFindingsPage } from "@/lib/social/findings/store"
import { withRlsAuth } from "@/lib/with-rls"

/** «Tapıntılar»: the shelves with their figures, the findings asked for, and what this person may do with them. */
export const GET = withRlsAuth("social", "read", async (req: NextRequest, auth) => {
  const asked = Object.fromEntries([...req.nextUrl.searchParams].filter(([, value]) => value !== ""))
  const parsed = findingAskSchema.safeParse(asked)
  if (!parsed.success) return NextResponse.json({ error: "Invalid query", code: "INVALID" }, { status: 400 })
  const viewer = await cardViewer(auth)
  const write = viewer.can("social", "write")
  const can = {
    write,
    ticket: write && viewer.can("tickets", "write"),
    task: write && viewer.can("tasks", "write"),
    lead: write && viewer.can("leads", "write"),
    legal: write && viewer.can("social-legal", "write"),
  }
  const mayLegal = viewer.can("social-legal")
  const page = await loadFindingsPage(auth.orgId, parsed.data, { mayLegal })
  return NextResponse.json({ success: true, data: { ...page, can: { ...can, seeLegal: mayLegal } } })
})
