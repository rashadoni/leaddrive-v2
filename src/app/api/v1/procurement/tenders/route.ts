import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canWriteProcurement } from "@/lib/procurement/access"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { createTender, listTenders } from "@/lib/procurement/tender/store"

/** Sealed tenders (docs/module-plans/procurement-merge.md, stage 4); `?request=` — of one request. */
export const GET = withRlsAuth("procurement", "read", async (req, { orgId, role }) =>
  NextResponse.json({ success: true, data: { tenders: await listTenders(orgId, { requestId: req.nextUrl.searchParams.get("request") ?? undefined }), mayWrite: canWriteProcurement(role) } }))

const id = z.string().min(1).max(64)
const schema = z.object({
  requestId: id, title: z.string().trim().min(1).max(200), pauseDays: z.number().int().min(0).max(30),
  lots: z.array(z.object({ id, name: z.string().trim().min(1).max(120), itemIds: z.array(id).min(1).max(200) }).strict()).min(1).max(50),
  criteria: z.array(z.object({ id, kind: z.enum(["price", "lead", "people"]), name: z.string().trim().min(1).max(120), weight: z.number().int().min(1).max(100) }).strict()).min(1).max(8),
  questions: z.array(z.object({ text: z.string().max(500), kind: z.enum(["yes_no", "text"]), must: z.boolean() }).strict()).max(30).optional(),
  suppliers: z.array(z.object({ supplierId: id, email: z.string().max(200).nullable().optional(), phone: z.string().max(60).nullable().optional() }).strict()).min(1).max(30),
  dueDay: z.string().max(10), message: z.string().max(2000).nullable().optional(), lang: z.enum(["az", "ru", "en"]).optional(),
}).strict()
export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await createTender(orgId, userId, parsed.data) }, { status: 201 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
