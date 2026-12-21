import { z } from "zod"
import { platformAnswer, platformRefusal, platformRoute } from "@/lib/platform-admin/route"
import { setPasswordSignIn } from "@/lib/platform-admin/devices"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ open: z.boolean() })

/** PUT — whether the CRM password still opens the administration (lib/platform-admin/password-sign-in). */
export const PUT = platformRoute({ fresh: true }, async ({ req, session, origin }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  if (!await setPasswordSignIn(session.userId, parsed.data.open)) return platformRefusal("NOT_PROVEN", 409)
  await recordPlatformEvent({ kind: parsed.data.open ? "password_sign_in_on" : "password_sign_in_off", userId: session.userId, origin })
  void alertPlatformAdmin(session.userId, parsed.data.open ? "прежний вход по паролю снова включён" : "прежний вход по паролю выключен", origin)
  return platformAnswer({ ok: true })
})
