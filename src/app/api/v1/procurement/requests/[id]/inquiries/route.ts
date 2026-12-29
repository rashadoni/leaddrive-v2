import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { badRequest, canWriteProcurement, notFound, readJsonBody } from "@/lib/procurement/access"
import { InquiryRefusal, askSuppliers, readInquiries } from "@/lib/procurement/inquiry/store"

/** «Kimdən qiymət istəyək?» of one request (docs/module-plans/procurement-merge.md, stage 1): who was asked and what they said; asking more suppliers. */
type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }, { params }: Ctx) => {
  const data = await readInquiries(orgId, (await params).id, { send: canWriteProcurement(role) })
  return data ? NextResponse.json({ success: true, data }) : notFound()
})

const schema = z.object({
  suppliers: z.array(z.object({ supplierId: z.string().min(1).max(64), email: z.string().max(200).nullable().optional(), phone: z.string().max(60).nullable().optional() }).strict()).min(1).max(60),
  dueDay: z.string().max(10).nullable().optional(),
  message: z.string().max(2000).nullable().optional(),
  lang: z.enum(["az", "ru", "en"]).optional(),
}).strict()

export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const read = await readJsonBody(req)
  if (!read.ok) return read.response
  const parsed = schema.safeParse(read.body)
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid input", "INVALID")
  try {
    const made = await askSuppliers({ orgId, userId, requestId: (await params).id, ...parsed.data })
    return NextResponse.json({ success: true, data: made }, { status: 201 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
