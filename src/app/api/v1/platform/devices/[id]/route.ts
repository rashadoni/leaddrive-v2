import { platformAnswer, platformRefusal, platformRoute } from "@/lib/platform-admin/route"
import { removeDevice } from "@/lib/platform-admin/devices"
import { alertPlatformAdmin, recordPlatformEvent } from "@/lib/platform-admin/journal"

/** DELETE — the device signs in no more, and what is open on it closes. */
export const DELETE = platformRoute({ fresh: true }, async ({ session, origin }, { id }) => {
  const removed = await removeDevice(session.userId, id)
  if (!removed.ok) return removed.reason === "last" ? platformRefusal("LAST_DEVICE", 409) : platformRefusal("NOT_FOUND", 404)
  await recordPlatformEvent({ kind: "device_removed", userId: session.userId, detail: { label: removed.label }, origin })
  void alertPlatformAdmin(session.userId, `отключено устройство «${removed.label}»`, origin)
  return platformAnswer({ ok: true, self: id === session.passkeyId })
})
