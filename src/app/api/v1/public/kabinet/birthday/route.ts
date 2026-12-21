import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { withKabinet, kabinetJson, kabinetRefusal } from "@/lib/mtm/kabinet/session"
import { setOwnBirthdayHidden } from "@/lib/mtm/announcements-store"

/** The person hides their birthday from colleagues, or shows it again (`{ hidden }`). */
export const POST = withKabinet(async (req, self) => {
  const body = await readJsonRequestWithinLimit(req, 256)
  const hidden = body.ok && body.value && typeof body.value === "object" ? (body.value as Record<string, unknown>).hidden : undefined
  if (typeof hidden !== "boolean") return kabinetRefusal("KABINET_INVALID", 400)
  return kabinetJson({ success: true, data: await setOwnBirthdayHidden(self, hidden) })
})
