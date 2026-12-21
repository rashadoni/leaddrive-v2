import { z } from "zod"
import { platformAnswer, platformRefusal, platformRoute } from "@/lib/platform-admin/route"
import { setAlertTelegram } from "@/lib/platform-admin/devices"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

const bodySchema = z.object({ userId: z.string().max(64).nullable() })

/** PUT — whose Telegram hears about sign-ins; null sends letters instead. Says hello there at once. */
export const PUT = platformRoute({ fresh: true }, async ({ req, session, origin }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  if (!await setAlertTelegram(session.userId, parsed.data.userId)) return platformRefusal("NOT_FOUND", 404)
  await recordPlatformEvent({ kind: "alerts_changed", userId: session.userId, detail: { telegram: parsed.data.userId !== null }, origin })
  await alertPlatformAdmin(session.userId, "сообщения о входах будут приходить сюда", origin)
  return platformAnswer({ ok: true })
})
