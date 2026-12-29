import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { badRequest, readJsonBody } from "@/lib/procurement/access"
import { InquiryRefusal, changeInquiry } from "@/lib/procurement/inquiry/store"

/** One asking: another last day, «enough answers», called off. */
type Ctx = { params: Promise<{ id: string }> }
const schema = z.union([z.object({ dueDay: z.string().max(10) }).strict(), z.object({ status: z.enum(["closed", "cancelled"]) }).strict()])

export const PATCH = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const read = await readJsonBody(req)
  if (!read.ok) return read.response
  const parsed = schema.safeParse(read.body)
  if (!parsed.success) return badRequest("Invalid input", "INVALID")
  try {
    await changeInquiry(orgId, userId, (await params).id, parsed.data)
    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
