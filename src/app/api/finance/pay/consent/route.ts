import { NextResponse } from "next/server"
import { z } from "zod"
import { agreeToMany, PayError, payRefused } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

/** POST — «Baxıb razılıq ver»: one press over the payments a person has ticked. */
export const POST = withRlsAuth("finance", "write", async (req, auth) => {
  const parsed = z.object({ keys: z.array(z.string().max(80)).min(1).max(100) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    if (auth.principalType !== "session") throw new PayError("PERSON_ONLY")
    return NextResponse.json({ data: await agreeToMany(auth, parsed.data.keys) })
  } catch (error) { return payRefused(error) }
})
