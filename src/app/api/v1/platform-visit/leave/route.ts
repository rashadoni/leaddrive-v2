import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { PLATFORM_ADMIN_ORIGIN } from "@/lib/platform-admin/host"
import { recordPlatformEvent } from "@/lib/platform-admin/journal"
import { platformOrigin } from "@/lib/platform-admin/route"
import { endVisit } from "@/lib/platform-admin/visits"

/** POST — «Выйти от клиента», in the client's CRM: the visit is over, and with it this session. */
export const POST = withRlsSessionAuth(async (req, { userId }) => {
  const visitId = (await auth())?.user?.platformVisit?.id
  if (!visitId) return NextResponse.json({ error: "Not a visit" }, { status: 409 })
  const ended = await endVisit(visitId, userId)
  if (ended) {
    await recordPlatformEvent({ kind: "visit_closed", userId: ended.adminUserId, origin: platformOrigin(req), detail: { visitId, organizationId: ended.organizationId } })
  }
  return NextResponse.json({ back: `${PLATFORM_ADMIN_ORIGIN}/admin/tenants${ended ? `/${ended.organizationId}` : ""}` })
})
