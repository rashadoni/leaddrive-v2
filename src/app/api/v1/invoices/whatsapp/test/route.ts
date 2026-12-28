import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { sendTestToSelf } from "@/lib/invoices/whatsapp/switch"

const STATUS = { NOT_WORKING: 409, NO_PHONE: 422, NO_INVOICE: 422, WHATSAPP_FAILED: 502 } as const
const schema = z.object({ kind: z.enum(["before", "late"]) }).strict()

/** «Özümə sınaq göndər»: the message to the phone of whoever presses; no customer hears of it. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const outcome = await sendTestToSelf(orgId, userId, parsed.data.kind)
  if (!outcome.ok) return NextResponse.json({ error: "Not sent", code: outcome.code }, { status: STATUS[outcome.code] })
  return NextResponse.json({ success: true, data: { phone: maskSignerPhone(outcome.phone) } })
})
