import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { mtmAppLanguage } from "@/lib/mtm/agent-language"
import { withKabinet, kabinetJson, kabinetRefusal } from "@/lib/mtm/kabinet/session"
import { saveOwnLanguage } from "@/lib/mtm/kabinet/panel"

/** The language of the kabinet is the person's language: their notices are written in it too, as with Time's switch. */
export const PUT = withKabinet(async (req, self) => {
  const body = await readJsonRequestWithinLimit(req, 256)
  const language = body.ok && body.value && typeof body.value === "object" ? mtmAppLanguage((body.value as Record<string, unknown>).language) : null
  if (!language) return kabinetRefusal("KABINET_INVALID", 400)
  if (!(await saveOwnLanguage(self, language))) return kabinetRefusal("KABINET_SIGNED_OUT", 401)
  return kabinetJson({ success: true, data: { language } })
})
