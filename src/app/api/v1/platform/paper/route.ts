import { z } from "zod"
import { platformAnswer, platformOpenRoute, platformRefusal, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_DEVICE_COOKIE, PLATFORM_SESSION_COOKIE } from "@/lib/platform-admin/host"
import { usePaperCode } from "@/lib/platform-admin/devices"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ code: z.string().min(1).max(40) })

/** POST — a code from paper, after the letter's. Opens a session that can add a device and nothing else. */
export const POST = platformOpenRoute(async ({ req, origin }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  const result = await usePaperCode(req.cookies.get(PLATFORM_DEVICE_COOKIE)?.value, parsed.data.code, origin)
  if (!result.ok) {
    if (result.userId) {
      await recordPlatformEvent({ kind: "paper_code_wrong", userId: result.userId, origin })
      if (result.reason === "too_many") void alertPlatformAdmin(result.userId, "кто-то подбирает запасной код", origin)
    }
    if (result.reason === "wrong") return platformRefusal("WRONG_CODE", 400)
    return result.reason === "too_many" ? platformRefusal("TOO_MANY", 429) : platformRefusal("EXPIRED", 410)
  }
  await recordPlatformEvent({ kind: "paper_code_used", userId: result.userId, detail: { left: result.left }, origin })
  void alertPlatformAdmin(result.userId, "вход по запасному коду", origin)
  const response = platformAnswer({ ok: true, left: result.left })
  setPlatformCookie(response, PLATFORM_SESSION_COOKIE, result.token, result.maxAgeSeconds)
  return response
})
