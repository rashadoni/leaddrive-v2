import { NextResponse } from "next/server"
import { z } from "zod"
import { payMany, payRefused } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

/** POST — «Bu həftəninkini ödə»: the ticked payments, each whole, from one account on one day. */
export const POST = withRlsAuth("finance", "write", async (req, auth) => {
  const parsed = z.object({ keys: z.array(z.string().max(80)).min(1).max(100), place: z.string().max(64).nullish(), date: z.string().min(1).max(50) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    return NextResponse.json({ data: await payMany(auth, parsed.data.keys, { place: parsed.data.place || null, date: parsed.data.date }) })
  } catch (error) { return payRefused(error) }
})
