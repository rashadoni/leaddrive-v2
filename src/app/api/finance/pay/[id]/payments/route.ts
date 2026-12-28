import { NextResponse } from "next/server"
import { z } from "zod"
import { payRefused, recordPay } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const schema = z.object({
  amount: z.union([z.string().min(1).max(64), z.number()]).nullish(),
  /** One of the company's bank accounts, «cash», or nothing. */
  place: z.string().max(64).nullish(),
  date: z.string().min(1).max(50),
  reference: z.string().max(200).nullish(),
  /** The envelope of «Ayrılmış pul» the money was kept in: what it holds of the sum is taken from there. */
  envelope: z.string().max(100).nullish(),
}).strict()

/** POST — «Ödədim, yaz»: the money has been sent by the person; here it is written down. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    const { amount, place, date, reference, envelope } = parsed.data
    return NextResponse.json({ data: await recordPay(auth, id, { amount: amount ?? null, place: place || null, date, reference, envelope: envelope || null }) }, { status: 201 })
  } catch (error) { return payRefused(error) }
})
