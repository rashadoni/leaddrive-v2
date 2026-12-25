import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { decideFinding } from "@/lib/social/findings/store"
import { withSocialMonitoringMutationFence } from "@/lib/social/with-monitoring-mutation-fence"

const schema = z.object({ action: z.enum(["seen", "replied", "not_ours", "undo"]) }).strict()

type RouteContext = { params: Promise<{ id: string }> }

/** What was decided about a finding, or the decision taken back. A finding given to somebody is changed where it was given. */
export const POST = withSocialMonitoringMutationFence<RouteContext>("social", "write", async (req: NextRequest, auth, { params }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid action", code: "INVALID" }, { status: 400 })
  const done = await decideFinding(auth.orgId, auth.userId, id, parsed.data.action)
  return done
    ? NextResponse.json({ success: true })
    : NextResponse.json({ error: "Already given to somebody or gone", code: "MOVED" }, { status: 409 })
})
