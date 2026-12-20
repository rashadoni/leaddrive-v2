import { NextRequest } from "next/server"
import { z } from "zod"
import { POST as timeCheckCode } from "@/app/api/v1/mtm/mobile/auth/code/verify/route"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { kabinetJson, kabinetRefusal, sameSiteWrite } from "@/lib/mtm/kabinet/session"
import { KabinetCompany, KabinetPhone, askTime, timeRefusal } from "@/lib/mtm/kabinet/time-sign-in"

const VerifySchema = z.object({
  company: KabinetCompany, phone: KabinetPhone, code: z.string().trim().regex(/^\d{6}$/), challengeId: z.string().uuid().nullish(),
}).strict()

/**
 * The code from WhatsApp. What it gives is Time's short-lived permission to set a password — the page keeps it in
 * memory for the next step, as the app does, and nothing else.
 */
export async function POST(req: NextRequest) {
  if (!sameSiteWrite(req)) return kabinetRefusal("KABINET_CROSS_SITE", 403)
  const body = await readJsonRequestWithinLimit(req, 2048)
  const parsed = body.ok ? VerifySchema.safeParse(body.value) : null
  if (!parsed?.success) return kabinetRefusal("KABINET_INVALID", 400)
  const answer = await askTime(req, timeCheckCode, "/api/v1/mtm/mobile/auth/code/verify", {
    organizationSlug: parsed.data.company, phone: parsed.data.phone, code: parsed.data.code, application: "TIME",
    ...(parsed.data.challengeId ? { challengeId: parsed.data.challengeId } : {}),
  })
  const data = (answer.body?.data ?? null) as Record<string, unknown> | null
  if (answer.status !== 200 || typeof data?.setupToken !== "string") return timeRefusal(answer)
  const agent = data.agent && typeof data.agent === "object" ? data.agent as Record<string, unknown> : null
  return kabinetJson({ success: true, data: { setupToken: data.setupToken, name: typeof agent?.name === "string" ? agent.name : null } })
}
