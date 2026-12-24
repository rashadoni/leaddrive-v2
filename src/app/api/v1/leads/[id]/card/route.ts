import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readLeadCard } from "@/lib/person-card/read-lead"
import { cardViewer } from "@/lib/person-card/viewer"

/** The lead's card in one request (src/lib/person-card): what to do now, and what the sections hold about him. Reads only. */
export const GET = withRlsAuth("leads", "read", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const card = await readLeadCard(await cardViewer(auth), id)
  if (!card) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: card })
})
