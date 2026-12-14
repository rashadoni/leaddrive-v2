import { z } from "zod"
import type { RegistrationResponseJSON } from "@simplewebauthn/server"
import { clearPlatformCookie, platformAnswer, platformOpenRoute, platformRefusal, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_DEVICE_COOKIE, PLATFORM_SESSION_COOKIE, PLATFORM_STEP_COOKIE } from "@/lib/platform-admin/host"
import { addDevice, rightToAddDevice } from "@/lib/platform-admin/devices"
import { checkNewFinger } from "@/lib/platform-admin/passkeys"
import { isFresh, openPlatformSession } from "@/lib/platform-admin/session"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({
  kind: z.enum(["this", "phone"]),
  replaces: z.string().max(64).nullish(),
  response: z.object({ id: z.string().min(1).max(1400) }).loose(),
})

/** POST — writes the device. The first one and the one added by paper are signed in with it at once. */
export const POST = platformOpenRoute(async ({ req, origin, session }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  const right = await rightToAddDevice(session, !!session && isFresh(session), req.cookies.get(PLATFORM_DEVICE_COOKIE)?.value)
  if (!right) return platformRefusal("CODE_FIRST", 403)
  const key = await checkNewFinger(req.cookies.get(PLATFORM_STEP_COOKIE)?.value, right.user.id, parsed.data.response as unknown as RegistrationResponseJSON)
  if (!key) return platformRefusal("REFUSED", 400)
  const label = parsed.data.kind === "phone" ? "Телефон" : origin.device
  const added = await addDevice(right, key, label, parsed.data.replaces ?? null)
  if (!added) return platformRefusal("CODE_FIRST", 403)

  await recordPlatformEvent({ kind: "device_added", userId: right.user.id, detail: { label, how: right.how, removed: added.removed }, origin })
  void alertPlatformAdmin(right.user.id, `добавлено устройство «${label}»`, origin)
  const response = platformAnswer({ ok: true, id: added.id, first: right.how === "first" })
  clearPlatformCookie(response, PLATFORM_STEP_COOKIE)
  clearPlatformCookie(response, PLATFORM_DEVICE_COOKIE)
  if (right.how !== "another") {
    const opened = await openPlatformSession({ userId: right.user.id, passkeyId: added.id, origin })
    setPlatformCookie(response, PLATFORM_SESSION_COOKIE, opened.token, opened.maxAgeSeconds)
  }
  return response
})
