import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canWriteProcurement } from "@/lib/procurement/access"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { createInfo, listInfo } from "@/lib/procurement/info/store"

/** Information requests: questions to suppliers before a purchase (docs/module-plans/procurement-merge.md, stage 8). */
export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }) => NextResponse.json({ success: true, data: { list: await listInfo(orgId), mayWrite: canWriteProcurement(role) } }))

const id = z.string().min(1).max(64)
const schema = z.object({
  title: z.string().trim().min(1).max(200), about: z.string().max(3000).nullable().optional(), requestId: id.nullable().optional(),
  questions: z.array(z.object({ text: z.string().max(500), kind: z.enum(["yes_no", "text"]), must: z.boolean() }).strict()).min(1).max(30),
  suppliers: z.array(z.object({ supplierId: id, email: z.string().max(200).nullable().optional(), phone: z.string().max(60).nullable().optional() }).strict()).min(1).max(30),
  dueDay: z.string().max(10), lang: z.enum(["az", "ru", "en"]).optional(),
}).strict()
export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await createInfo(orgId, userId, parsed.data) }, { status: 201 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
