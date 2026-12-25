import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { cardViewer } from "@/lib/person-card/viewer"
import { loadPanel } from "@/lib/social/findings/panel-store"
import { withRlsAuth } from "@/lib/with-rls"

const schema = z.object({ brand: z.string().trim().min(1).max(128).optional(), days: z.enum(["7", "30"]).default("7") })

/** «Panel»: what is written about the brands, what waits for a decision, and where nobody is looking now. */
export const GET = withRlsAuth("social", "read", async (req: NextRequest, auth) => {
  const parsed = schema.safeParse(Object.fromEntries([...req.nextUrl.searchParams].filter(([, value]) => value !== "")))
  if (!parsed.success) return NextResponse.json({ error: "Invalid query", code: "INVALID" }, { status: 400 })
  const viewer = await cardViewer(auth)
  const data = await loadPanel(auth.orgId, { brand: parsed.data.brand, days: parsed.data.days === "30" ? 30 : 7 }, { mayLegal: viewer.can("social-legal") })
  return NextResponse.json({ success: true, data: { ...data, write: viewer.can("social", "write") } })
})
