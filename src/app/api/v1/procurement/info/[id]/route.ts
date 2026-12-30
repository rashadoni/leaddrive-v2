import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { canWriteProcurement, notFound } from "@/lib/procurement/access"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { changeInfo, readInfo } from "@/lib/procurement/info/store"

type Ctx = { params: Promise<{ id: string }> }
export const GET = withRlsAuth("procurement", "read", async (_req, { orgId, role }, { params }: Ctx) => {
  const write = canWriteProcurement(role), card = await readInfo(orgId, (await params).id, { write })
  return card ? NextResponse.json({ success: true, data: { ...card, mayWrite: write } }) : notFound()
})

const id = z.string().min(1).max(64)
const schema = z.discriminatedUnion("act", [
  z.object({ act: z.literal("extend"), dueDay: z.string().max(10) }).strict(), z.object({ act: z.literal("close") }).strict(),
  z.object({ act: z.literal("add"), suppliers: z.array(z.object({ supplierId: id, email: z.string().max(200).nullable().optional() }).strict()).min(1).max(30) }).strict(),
  z.object({ act: z.literal("fits"), inviteId: id, fits: z.boolean().nullable() }).strict(), z.object({ act: z.literal("remind"), inviteId: id, email: z.string().max(200).nullable().optional() }).strict(),
])
export const PATCH = withRlsAuth("procurement", "write", async (req, { orgId, userId }, { params }: Ctx) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await changeInfo(orgId, userId, (await params).id, parsed.data) })
  } catch (error) {
    if (error instanceof InquiryRefusal) return NextResponse.json({ error: error.code, code: error.code }, { status: error.status })
    throw error
  }
})
