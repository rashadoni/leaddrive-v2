import { z } from "zod"
import { platformAnswer, platformOpenRoute, platformRefusal, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_DEVICE_COOKIE } from "@/lib/platform-admin/host"
import { sendDeviceCode } from "@/lib/platform-admin/devices"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ setup: z.string().min(20).max(128).optional() })
const REFUSALS = { too_many: ["TOO_MANY", 429], expired: ["EXPIRED", 410], not_ready: ["NOT_READY", 409], mail_failed: ["MAIL_FAILED", 502] } as const

/** POST — sends the new device's code to the administrator's e-mail; `setup` is the token of the first link. */
export const POST = platformOpenRoute(async ({ req, origin }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  const result = await sendDeviceCode(parsed.data.setup ?? null, origin)
  if (!result.ok) {
    const [code, status] = REFUSALS[result.reason]
    return platformRefusal(code, status)
  }
  await recordPlatformEvent({ kind: "device_code_sent", userId: result.userId, origin })
  if (!parsed.data.setup) void alertPlatformAdmin(result.userId, "кто-то просит код для нового устройства", origin)
  const response = platformAnswer({ ok: true })
  setPlatformCookie(response, PLATFORM_DEVICE_COOKIE, result.stepToken, 1800)
  return response
})
