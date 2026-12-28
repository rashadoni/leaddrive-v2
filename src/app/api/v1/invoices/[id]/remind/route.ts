import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { remindOfInvoice, reminderWay, type RemindRefusal } from "@/lib/invoices/remind"

const schema = z.object({ channel: z.enum(["email", "whatsapp"]), message: z.string().trim().min(1).max(2000).optional(), to: z.string().trim().max(200).optional(), by: z.literal("company").optional() }).strict()
const STATUS: Record<RemindRefusal, number> = { NOT_FOUND: 404, NOT_OPEN: 409, CONTRACT_NOT_SIGNED: 409, NO_EMAIL: 422, NO_PHONE: 422, MAIL_NOT_CONNECTED: 422, MAIL_FAILED: 502, WHATSAPP_FAILED: 502 }

/** How a reminder of this invoice would go now: the form shows the very sentence, or says why it is a letter. */
export const GET = withRlsAuth("invoices", "read", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const way = await reminderWay(orgId, (await params).id)
  return way ? NextResponse.json({ success: true, data: way }) : NextResponse.json({ error: "Not found" }, { status: 404 })
})

/** «Xatırlat» on one invoice: a letter, a message from the company's own number (`by: "company"`), or the address that opens WhatsApp with the text ready. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const outcome = await remindOfInvoice(orgId, id, { ...parsed.data, userId })
    if (outcome.ok) return NextResponse.json({ success: true, data: { whatsappUrl: outcome.whatsappUrl ?? null, went: outcome.went ?? null, instead: outcome.instead === true } })
    return NextResponse.json({ error: "The reminder was not sent", code: outcome.code, contractNumber: outcome.contractNumber }, { status: STATUS[outcome.code] })
  } catch (error) {
    console.error("[invoices/remind one]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
