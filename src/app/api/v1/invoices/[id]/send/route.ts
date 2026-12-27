import { NextResponse } from "next/server"
import { z } from "zod"
import { withRls } from "@/lib/with-rls"
import { heldText } from "@/lib/clm/invoice-hold"
import { InvoiceMailRefusedError, sendInvoiceToClient } from "@/lib/invoices/send-invoice"

const sendSchema = z.object({
  recipientEmail: z.string().email(),
  subject: z.string().optional(),
  message: z.string().optional(),
})

/** «Send» on an invoice: src/lib/invoices/send-invoice.ts, the same way a recurring invoice sends itself. */
export const POST = withRls(async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  const body = await req.json()
  const parsed = sendSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  try {
    const outcome = await sendInvoiceToClient(orgId, id, parsed.data)
    if (outcome.sent) return NextResponse.json({ success: true })
    if (outcome.code === "NOT_FOUND") return NextResponse.json({ error: "Not found" }, { status: 404 })
    // An invoice of a contract that has not taken effect stays with us (src/lib/clm/invoice-hold.ts).
    if (outcome.code === "HELD") return NextResponse.json({ error: heldText(outcome.hold), ...outcome.hold }, { status: 409 })
    return NextResponse.json({ error: "The company has no mail connected", code: outcome.code }, { status: 422 })
  } catch (e) {
    if (e instanceof InvoiceMailRefusedError) {
      console.error("[invoices/send] the mail server refused the letter", e.message)
      return NextResponse.json({ error: "The mail server did not take the letter", code: "MAIL_FAILED" }, { status: 502 })
    }
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
