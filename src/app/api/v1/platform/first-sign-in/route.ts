import { z } from "zod"
import { checkRateLimit } from "@/lib/rate-limit"
import { platformAnswer, platformOpenRoute, platformRefusal, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_DEVICE_COOKIE } from "@/lib/platform-admin/host"
import { sendDeviceCode, startFirstDevice } from "@/lib/platform-admin/devices"
import { recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ email: z.string().trim().min(3).max(320), password: z.string().min(1).max(200) })
const REFUSALS = {
  closed: ["ALREADY_SET_UP", 409], wrong: ["WRONG_PASSWORD", 401], too_many: ["TOO_MANY", 429], second_factor: ["SECOND_FACTOR", 409],
} as const
const LETTER_REFUSALS = { too_many: ["TOO_MANY", 429], expired: ["EXPIRED", 410], not_ready: ["NOT_READY", 409], mail_failed: ["MAIL_FAILED", 502] } as const

/** POST — while no device is in: the administrator's own password, then the letter. It opens nothing by itself. */
export const POST = platformOpenRoute(async ({ req, origin }) => {
  const body = bodySchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return platformRefusal("WRONG_PASSWORD", 400)
  if (!checkRateLimit(`platform-first:${origin.ip ?? "?"}`, { maxRequests: 5, windowMs: 60_000 })) return platformRefusal("TOO_MANY", 429)
  const started = await startFirstDevice(body.data.email, body.data.password, origin)
  if (!started.ok) {
    if (started.reason === "wrong") await recordPlatformEvent({ kind: "sign_in_refused", detail: { reason: "password" }, origin })
    return platformRefusal(...REFUSALS[started.reason])
  }
  const letter = await sendDeviceCode(started.setupToken, origin)
  if (!letter.ok) return platformRefusal(...LETTER_REFUSALS[letter.reason])
  await recordPlatformEvent({ kind: "device_code_sent", userId: letter.userId, origin })
  const response = platformAnswer({ setup: started.setupToken })
  setPlatformCookie(response, PLATFORM_DEVICE_COOKIE, letter.stepToken, 1800)
  return response
})
