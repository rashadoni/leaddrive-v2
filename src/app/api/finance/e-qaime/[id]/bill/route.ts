/**
 * POST — the supplier's bill of an incoming e-qaimə (src/lib/finance/e-qaime-bill.ts).
 * `{}` makes a draft; `{ evenIfSimilar: true }` after the person has seen the likely bills; `{ billId }` ties one of them.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { billRefused } from "@/lib/finance/bill-http"
import { EQaimeBillError, billFromEQaime, tieBillToEQaime } from "@/lib/finance/e-qaime-bill"

type RouteContext = { params: Promise<{ id: string }> }
const bodySchema = z.object({ billId: z.string().min(1).max(100).optional(), evenIfSimilar: z.boolean().optional() }).strict()

export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId, userId }, { params }) => {
  const { id } = await params
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  const { billId, evenIfSimilar } = parsed.data
  try {
    const data = billId ? await tieBillToEQaime(orgId, id, billId) : await billFromEQaime(orgId, userId || null, id, evenIfSimilar === true)
    return NextResponse.json({ data }, { status: billId ? 200 : 201 })
  } catch (error) {
    if (!(error instanceof EQaimeBillError)) return billRefused(error)
    const status = error.code === "NOT_FOUND" || error.code === "BILL_NOT_FOUND" ? 404 : 409
    return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status })
  }
})
