import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canSeeProcurementCosts, canWriteProcurement, notFound, withoutPrices } from "@/lib/procurement/access"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { PAPER_KINDS } from "@/lib/procurement/supplier-card/rules"
import { changeSupplier, readSupplierCard } from "@/lib/procurement/supplier-card/store"

type Ctx = { params: Promise<{ id: string }> }
/** One supplier. The papers hold bank details: they are read by those who buy; the prices — by those who see purchase prices. */
export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }, { params }: Ctx) => {
  const write = canWriteProcurement(role), sums = canSeeProcurementCosts(role)
  const card = await readSupplierCard(orgId, (await params).id, { write })
  if (!card) return notFound()
  const shown = { ...card, ...(write ? {} : { papers: [], check: null }), ...(sums ? {} : { prices: [], bought: [], spend: [] }), mayWrite: write, sums }
  return NextResponse.json({ success: true, data: sums ? shown : withoutPrices(shown) })
})

const id = z.string().min(1).max(64), words = (max: number) => z.string().max(max).nullable().optional()
const schema = z.discriminatedUnion("act", [
  z.object({ act: z.literal("decide"), decision: z.enum(["approved", "closed"]).nullable(), reason: words(500) }).strict(),
  z.object({ act: z.literal("check") }).strict(),
  z.object({ act: z.literal("ask_papers"), papers: z.array(z.object({ kind: z.enum(PAPER_KINDS), name: z.string().max(120).optional() }).strict()).min(1).max(15), email: words(200), lang: z.string().max(5).optional() }).strict(),
  z.object({ act: z.literal("accept_paper"), paperId: id }).strict(), z.object({ act: z.literal("refuse_paper"), paperId: id, reason: z.string().max(500) }).strict(), z.object({ act: z.literal("drop_paper"), paperId: id }).strict(),
  z.object({ act: z.literal("agree_price"), name: z.string().trim().min(1).max(300), unit: words(40), productId: id.nullable().optional(), price: z.number().positive().max(1e12), currency: z.string().regex(/^[A-Z]{3}$/), validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((day) => !Number.isNaN(Date.parse(`${day}T00:00:00Z`))) }).strict(),
  z.object({ act: z.literal("drop_price"), priceId: id }).strict(),
  z.object({ act: z.literal("contact"), name: z.string().max(200).optional(), voen: words(40), director: words(200), phone: words(60), email: words(200).refine((v) => !v || z.string().email().safeParse(v.trim()).success), website: words(300), address: words(500), city: words(120), description: words(2000) }).strict(),
])
export const PATCH = withRlsAuth("procurement", "write", async (req, { orgId, userId, role }, { params }: Ctx) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: parsed.error.issues[0]?.path[0] === "email" ? "EMAIL" : "INVALID" }, { status: 400 })
  if (["agree_price", "drop_price"].includes(parsed.data.act) && !canSeeProcurementCosts(role)) return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  try {
    return NextResponse.json({ success: true, data: await changeSupplier(orgId, userId, (await params).id, parsed.data) })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
