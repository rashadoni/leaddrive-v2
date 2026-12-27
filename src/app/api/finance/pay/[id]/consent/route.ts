import { NextResponse } from "next/server"
import { z } from "zod"
import { answerConsent, PayError, payRefused, remindOfConsent } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const schema = z.object({ answer: z.enum(["yes", "no", "back", "remind"]), reason: z.string().max(1000).nullish() }).strict()

/** POST — «Razıyam», «İmtina et», «İmtinanı geri götür»; «Direktora xatırlat» from the person who waits. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    if (parsed.data.answer === "remind") await remindOfConsent(auth, id)
    else {
      // A consent is a person's word: an API key acts as an administrator, but it does not agree for one.
      if (auth.principalType !== "session") throw new PayError("PERSON_ONLY")
      await answerConsent(auth, id, parsed.data.answer, parsed.data.reason ?? null)
    }
    return NextResponse.json({ success: true })
  } catch (error) { return payRefused(error) }
})
