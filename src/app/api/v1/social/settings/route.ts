import { NextRequest, NextResponse } from "next/server"
import { cardViewer } from "@/lib/person-card/viewer"
import { readSocialSettings, saveSocialSettings } from "@/lib/social/settings/store"
import { withRlsAuth } from "@/lib/with-rls"

/** «Parametrlər»: who is told of a complaint, where the brands are looked for, how the replies sound, the legal list. */
export const GET = withRlsAuth("social", "read", async (_req: NextRequest, auth) => {
  const viewer = await cardViewer(auth)
  return NextResponse.json({ success: true, data: { ...await readSocialSettings(auth.orgId, { mayLegal: viewer.can("social-legal") }), write: viewer.can("social", "write") } })
})

export const PUT = withRlsAuth("social", "write", async (req: NextRequest, auth) => {
  if (auth.principalType !== "session") return NextResponse.json({ error: "A person only", code: "SESSION_ONLY" }, { status: 403 })
  const saved = await saveSocialSettings(auth.orgId, auth.userId, await req.json().catch(() => null))
  if (saved !== "ok") return NextResponse.json({ error: "The setting cannot be saved", code: saved.toUpperCase() }, { status: 400 })
  const viewer = await cardViewer(auth)
  return NextResponse.json({ success: true, data: { ...await readSocialSettings(auth.orgId, { mayLegal: viewer.can("social-legal") }), write: true } })
})
