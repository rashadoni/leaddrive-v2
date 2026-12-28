import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { changePrice, PRICE_MAX, skipRun } from "@/lib/invoices/monthly-change"

type RouteContext = { params: Promise<{ id: string }> }
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const bodySchema = z.discriminatedUnion("act", [
  z.object({ act: z.literal("skip"), day }).strict(),
  z.object({ act: z.literal("unskip"), day }).strict(),
  z.object({ act: z.literal("price"), total: z.number().finite().positive().max(PRICE_MAX), from: day }).strict(),
  z.object({ act: z.literal("price-off") }).strict(),
])

/** What comes next of a schedule: pass a day over or take it back, a new price from a month on, or that price taken back. */
export const POST = withRlsAuth<RouteContext>("invoices", "write", async (req, { orgId, userId }, { params }) => {
  const { id } = await params
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })
  const body = parsed.data
  try {
    const outcome = body.act === "price" ? await changePrice(orgId, id, { total: body.total, from: body.from }, userId)
      : body.act === "price-off" ? await changePrice(orgId, id, null, userId)
      : await skipRun(orgId, id, body.day, body.act === "skip", userId)
    if (!outcome.ok) return NextResponse.json({ error: outcome.code, code: outcome.code }, { status: outcome.code === "NOT_FOUND" ? 404 : 409 })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[recurring-invoices/next]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
