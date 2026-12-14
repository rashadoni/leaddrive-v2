import { z } from "zod"
import { platformAnswer, platformRefusal, platformRoute } from "@/lib/platform-admin/route"
import { openVisit } from "@/lib/platform-admin/visits"
import { recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ organizationId: z.string().min(1).max(64), reason: z.string().trim().min(3).max(200) })

/** POST — into a client's CRM for half an hour: the reason first, then the address to go to. */
export const POST = platformRoute({}, async ({ req, session, origin }) => {
  const body = bodySchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return platformRefusal("REASON_REQUIRED", 400)
  const visit = await openVisit({ adminUserId: session.userId, platformSessionId: session.id, ...body.data })
  if (!visit.ok) return platformRefusal(visit.reason === "suspended" ? "CLIENT_OFF" : "NOT_FOUND", visit.reason === "suspended" ? 409 : 404)
  await recordPlatformEvent({
    kind: "visit_opened", userId: session.userId, origin,
    detail: { visitId: visit.visitId, organizationId: body.data.organizationId, company: visit.company, reason: body.data.reason },
  })
  const crm = process.env.NEXTAUTH_URL || "https://app.leaddrivecrm.org"
  // After the «#»: the ticket reaches no log and no referrer.
  return platformAnswer({ url: `${new URL(crm).origin}/login/visit#${visit.ticket}` })
})
