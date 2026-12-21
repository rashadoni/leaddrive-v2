import { NextRequest } from "next/server"
import { z } from "zod"
import { POST as timeSetPassword } from "@/app/api/v1/mtm/mobile/auth/password/route"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { kabinetRefusal, sameSiteWrite } from "@/lib/mtm/kabinet/session"
import { KabinetCompany, askTime, keepTimeSession } from "@/lib/mtm/kabinet/time-sign-in"

const PasswordSchema = z.object({ company: KabinetCompany, setupToken: z.string().min(1).max(2048), password: z.string().min(1).max(1024) }).strict()

/**
 * The new password, with the permission the code gave. It is Time's password — the phone and the computer have one —
 * and the person is signed in with it at once. Time on another phone signs in again: its old token named the old one.
 */
export async function POST(req: NextRequest) {
  if (!sameSiteWrite(req)) return kabinetRefusal("KABINET_CROSS_SITE", 403)
  const body = await readJsonRequestWithinLimit(req, 4096)
  const parsed = body.ok ? PasswordSchema.safeParse(body.value) : null
  if (!parsed?.success) return kabinetRefusal("KABINET_INVALID", 400)
  const answer = await askTime(req, timeSetPassword, "/api/v1/mtm/mobile/auth/password", {
    organizationSlug: parsed.data.company, setupToken: parsed.data.setupToken, password: parsed.data.password, application: "TIME",
  })
  return keepTimeSession(req, answer)
}
