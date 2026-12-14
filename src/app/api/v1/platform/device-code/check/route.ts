import { z } from "zod"
import { platformAnswer, platformOpenRoute, platformRefusal } from "@/lib/platform-admin/route"
import { PLATFORM_DEVICE_COOKIE } from "@/lib/platform-admin/host"
import { checkDeviceCode } from "@/lib/platform-admin/devices"
import { recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ code: z.string().trim().regex(/^\d{6}$/) })

/** POST — the six digits from the letter. */
export const POST = platformOpenRoute(async ({ req, origin }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  const result = await checkDeviceCode(req.cookies.get(PLATFORM_DEVICE_COOKIE)?.value, parsed.data.code)
  if (result.ok) return platformAnswer({ ok: true })
  if (result.userId) await recordPlatformEvent({ kind: "device_code_wrong", userId: result.userId, origin })
  if (result.reason === "wrong") return platformRefusal("WRONG_CODE", 400)
  return result.reason === "too_many" ? platformRefusal("TOO_MANY", 429) : platformRefusal("EXPIRED", 410)
})
