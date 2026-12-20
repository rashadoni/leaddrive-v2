import { NextRequest } from "next/server"
import { z } from "zod"
import { POST as timeLoginCode } from "@/app/api/v1/mtm/mobile/auth/code/route"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { kabinetJson, kabinetRefusal, sameSiteWrite } from "@/lib/mtm/kabinet/session"
import { KabinetCompany, KabinetLanguage, KabinetPhone, askTime, timeRefusal } from "@/lib/mtm/kabinet/time-sign-in"

const CodeSchema = z.object({ company: KabinetCompany, phone: KabinetPhone, language: KabinetLanguage.optional() }).strict()

/** A code to the number's WhatsApp — the first password, a forgotten one, or a new one (Time's own code). */
export async function POST(req: NextRequest) {
  if (!sameSiteWrite(req)) return kabinetRefusal("KABINET_CROSS_SITE", 403)
  const body = await readJsonRequestWithinLimit(req, 2048)
  const parsed = body.ok ? CodeSchema.safeParse(body.value) : null
  if (!parsed?.success) return kabinetRefusal("KABINET_INVALID", 400)
  const answer = await askTime(req, timeLoginCode, "/api/v1/mtm/mobile/auth/code", {
    organizationSlug: parsed.data.company, phone: parsed.data.phone, application: "TIME", reportUnknownPhone: true,
    ...(parsed.data.language ? { language: parsed.data.language } : {}),
  })
  if (answer.status !== 200) return timeRefusal(answer)
  const data = (answer.body?.data ?? {}) as Record<string, unknown>
  return kabinetJson({ success: true, data: {
    resendAfterSeconds: typeof data.resendAfterSeconds === "number" ? data.resendAfterSeconds : 60,
    expiresInSeconds: typeof data.expiresInSeconds === "number" ? data.expiresInSeconds : null,
    challengeId: typeof data.challengeId === "string" ? data.challengeId : null,
  } })
}
