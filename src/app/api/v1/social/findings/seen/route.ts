import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { findingFilterSchema } from "@/lib/social/findings/ask"
import { markCalmSeen } from "@/lib/social/findings/store"
import { withSocialMonitoringMutationFence } from "@/lib/social/with-monitoring-mutation-fence"

const schema = findingFilterSchema.extend({ asOf: z.string().datetime() }).strict()

/** All the undecided that are not unhappy, under the same filters, as of the moment the page was read. */
export const POST = withSocialMonitoringMutationFence("social", "write", async (req: NextRequest, auth) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })
  const { asOf, ...ask } = parsed.data
  return NextResponse.json({ success: true, data: { count: await markCalmSeen(auth.orgId, auth.userId, ask, new Date(asOf)) } })
})
