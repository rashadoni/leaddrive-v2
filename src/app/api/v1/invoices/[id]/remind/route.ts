import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { remindOfInvoice, type RemindRefusal } from "@/lib/invoices/remind"

const schema = z.object({ channel: z.enum(["email", "whatsapp"]), message: z.string().trim().min(1).max(2000).optional(), to: z.string().trim().max(200).optional() }).strict()
const STATUS: Record<RemindRefusal, number> = { NOT_FOUND: 404, NOT_OPEN: 409, CONTRACT_NOT_SIGNED: 409, NO_EMAIL: 422, NO_PHONE: 422, MAIL_NOT_CONNECTED: 422, MAIL_FAILED: 502 }

/** «Xatırlat» on one invoice: a letter, or the address that opens WhatsApp with the text ready. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const outcome = await remindOfInvoice(orgId, id, { ...parsed.data, userId })
    if (outcome.ok) return NextResponse.json({ success: true, data: { whatsappUrl: outcome.whatsappUrl ?? null } })
    return NextResponse.json({ error: "The reminder was not sent", code: outcome.code, contractNumber: outcome.contractNumber }, { status: STATUS[outcome.code] })
  } catch (error) {
    console.error("[invoices/remind one]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
