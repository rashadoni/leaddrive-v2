import { z } from "zod"
import type { AuthenticationResponseJSON } from "@simplewebauthn/server"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { clearPlatformCookie, platformAnswer, platformOpenRoute, platformRefusal, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_SESSION_COOKIE, PLATFORM_STEP_COOKIE } from "@/lib/platform-admin/host"
import { checkFinger } from "@/lib/platform-admin/passkeys"
import { openPlatformSession } from "@/lib/platform-admin/session"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ response: z.object({ id: z.string().min(1).max(1400) }).loose() })
const REFUSALS_QUIET_MS = 10 * 60_000

/** POST — a right finger opens a session; in a live one it only says «still him». */
export const POST = platformOpenRoute(async ({ req, origin, session }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  const result = await checkFinger(req.cookies.get(PLATFORM_STEP_COOKIE)?.value, parsed.data.response as unknown as AuthenticationResponseJSON)

  if (!result.ok) {
    if (result.reason !== "expired") {
      const before = await runWithRlsBypass(() => prisma.platformEvent.findFirst({
        where: { kind: "sign_in_refused", at: { gt: new Date(Date.now() - REFUSALS_QUIET_MS) } }, select: { id: true },
      }))
      await recordPlatformEvent({ kind: "sign_in_refused", userId: result.userId, detail: { reason: result.reason }, origin })
      if (result.userId && !before) await alertPlatformAdmin(result.userId, "кто-то пробовал войти в управление и не вошёл", origin)
    }
    const response = platformRefusal({ expired: "EXPIRED", unknown_device: "UNKNOWN_DEVICE", removed_device: "REMOVED_DEVICE", refused: "REFUSED" }[result.reason], 401)
    clearPlatformCookie(response, PLATFORM_STEP_COOKIE)
    return response
  }

  const response = platformAnswer({ ok: true })
  clearPlatformCookie(response, PLATFORM_STEP_COOKIE)
  if (session?.passkeyId && session.userId === result.userId) {
    await runWithRlsBypass(() => prisma.platformSession.updateMany({ where: { id: session.id, endedAt: null }, data: { verifiedAt: new Date(), lastSeenAt: new Date() } }))
    return response
  }
  const { token, maxAgeSeconds } = await openPlatformSession({ userId: result.userId, passkeyId: result.passkeyId, origin })
  setPlatformCookie(response, PLATFORM_SESSION_COOKIE, token, maxAgeSeconds)
  await recordPlatformEvent({ kind: "signed_in", userId: result.userId, detail: { by: result.label }, origin })
  void alertPlatformAdmin(result.userId, "вход в управление", origin)
  return response
})
