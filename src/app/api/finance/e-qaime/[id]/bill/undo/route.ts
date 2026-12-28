import { NextResponse } from "next/server"
import { payRefused, takeBackEQaime } from "@/lib/finance/pay/actions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

/** POST — «Geri al»: a bill that was tied is untied (`{ keep: true }`); one this person has just written from the invoice goes away. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const body = await req.json().catch(() => null) as { keep?: unknown } | null
  try {
    await takeBackEQaime(auth, (await params).id, body?.keep === true)
    return NextResponse.json({ success: true })
  } catch (error) { return payRefused(error) }
})
