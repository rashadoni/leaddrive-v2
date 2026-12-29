import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { badRequest, readJsonBody } from "@/lib/procurement/access"
import { InquiryRefusal, remindSupplier } from "@/lib/procurement/inquiry/store"

/** «Xatırlat», or the first letter to an address written later. */
type Ctx = { params: Promise<{ id: string; inviteId: string }> }
const schema = z.object({ email: z.string().max(200).optional() }).strict()

export const POST = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const read = await readJsonBody(req)
  if (!read.ok) return read.response
  const parsed = schema.safeParse(read.body)
  if (!parsed.success) return badRequest("Invalid input", "INVALID")
  try {
    const sent = await remindSupplier(orgId, userId, (await params).inviteId, parsed.data.email)
    return sent ? NextResponse.json({ success: true }) : NextResponse.json({ error: "EMAIL_FAILED", code: "EMAIL_FAILED" }, { status: 502 })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
