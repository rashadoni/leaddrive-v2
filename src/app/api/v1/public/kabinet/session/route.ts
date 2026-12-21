import { NextRequest } from "next/server"
import { z } from "zod"
import { POST as timeSignIn } from "@/app/api/v1/mtm/mobile/auth/route"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { clearKabinetCookie, kabinetJson, kabinetRefusal, resolveKabinetAuth, sameSiteWrite } from "@/lib/mtm/kabinet/session"
import { KabinetCompany, KabinetPhone, askTime, keepTimeSession } from "@/lib/mtm/kabinet/time-sign-in"

const SignInSchema = z.object({
  company: KabinetCompany,
  phone: KabinetPhone,
  password: z.string().min(1).max(1024),
}).strict()

/** Is this browser signed in to the kabinet? The page asks before it draws anything. */
export async function GET(req: NextRequest) {
  const auth = await resolveKabinetAuth(req)
  if (!auth) return clearKabinetCookie(kabinetRefusal("KABINET_SIGNED_OUT", 401))
  return kabinetJson({ success: true })
}

/** Sign in with the number and the password of Time. */
export async function POST(req: NextRequest) {
  if (!sameSiteWrite(req)) return kabinetRefusal("KABINET_CROSS_SITE", 403)
  const body = await readJsonRequestWithinLimit(req, 4096)
  const parsed = body.ok ? SignInSchema.safeParse(body.value) : null
  if (!parsed?.success) return kabinetRefusal("KABINET_INVALID", 400)
  const answer = await askTime(req, timeSignIn, "/api/v1/mtm/mobile/auth", {
    application: "TIME", phone: parsed.data.phone, password: parsed.data.password, organizationSlug: parsed.data.company,
  })
  return keepTimeSession(req, answer)
}

/** «Çıxış»: the cookie goes. Time on the phone stays signed in — it holds its own token. */
export async function DELETE(req: NextRequest) {
  if (!sameSiteWrite(req)) return kabinetRefusal("KABINET_CROSS_SITE", 403)
  return clearKabinetCookie(kabinetJson({ success: true }))
}
