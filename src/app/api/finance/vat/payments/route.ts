/** POST — VAT paid to a supplier: by hand, or a line of the bank statement tied to its invoice. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bodyOf, vatRoute } from "@/lib/finance/vat/http"
import { paymentSchema } from "@/lib/finance/vat/schemas"
import { addPayment } from "@/lib/finance/vat/store"

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => vatRoute(orgId, async () => {
  const body = await bodyOf(req, paymentSchema)
  if (body instanceof Response) return body
  return NextResponse.json({ data: { id: await addPayment(orgId, userId, body) } }, { status: 201 })
}))
