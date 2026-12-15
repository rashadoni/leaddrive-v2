import { z } from "zod"
import { clearPlatformCookie, platformAnswer, platformOpenRoute } from "@/lib/platform-admin/route"
import { PLATFORM_SESSION_COOKIE } from "@/lib/platform-admin/host"
import { endPlatformSessions } from "@/lib/platform-admin/session"
import { recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ everywhere: z.boolean().optional() })

/** POST — leaves here, or on every device at once. */
export const POST = platformOpenRoute(async ({ req, session, origin }) => {
  const everywhere = bodySchema.safeParse(await req.json().catch(() => null)).data?.everywhere === true && !!session?.passkeyId
  if (session) {
    await endPlatformSessions(everywhere ? { userId: session.userId } : { id: session.id })
    await recordPlatformEvent({ kind: everywhere ? "signed_out_everywhere" : "signed_out", userId: session.userId, origin })
  }
  const response = platformAnswer({ ok: true })
  clearPlatformCookie(response, PLATFORM_SESSION_COOKIE)
  return response
})
