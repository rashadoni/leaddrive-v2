import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts, canWriteProcurement, notFound } from "@/lib/procurement/access"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { changeTender, readTender } from "@/lib/procurement/tender/store"

type Ctx = { params: Promise<{ id: string }> }
/** One tender. Until the envelopes are opened the answer holds no price and no seal, whoever asks. */
export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, userId, role }, { params }: Ctx) => {
  const write = canWriteProcurement(role), sums = canSeeProcurementCosts(role)
  const card = await readTender(orgId, (await params).id, { userId, sums, send: write })
  return card ? NextResponse.json({ success: true, data: { ...card, mayWrite: write, mayJudge: sums, sums } }) : notFound()
})

const id = z.string().min(1).max(64), text = z.string().max(2000)
const schema = z.discriminatedUnion("act", [
  z.object({ act: z.literal("extend"), dueDay: z.string().max(10) }).strict(), z.object({ act: z.literal("say"), text }).strict(), z.object({ act: z.literal("answer"), questionId: id, text }).strict(), z.object({ act: z.literal("open") }).strict(),
  z.object({ act: z.literal("stars"), bidId: id, criterionId: id, stars: z.number().int().min(1).max(5) }).strict(), z.object({ act: z.literal("out"), bidId: id, reason: text }).strict(),
  z.object({ act: z.literal("decide"), awards: z.array(z.object({ lotId: id, bidId: id.nullable(), reason: text.nullable() }).strict()).min(1).max(50) }).strict(),
  z.object({ act: z.literal("withdraw"), reason: text }).strict(), z.object({ act: z.literal("order") }).strict(), z.object({ act: z.literal("cancel"), reason: text }).strict(),
])
/** The stars are given by whoever sees the prices; everything else is done by purchasing. */
export const PATCH = withRlsAuth("procurement", "read", async (req, { orgId, userId, role }, { params }: Ctx) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  if (parsed.data.act === "stars" ? !canSeeProcurementCosts(role) : !canWriteProcurement(role)) return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  try {
    return NextResponse.json({ success: true, data: await changeTender(orgId, userId, (await params).id, parsed.data) })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
