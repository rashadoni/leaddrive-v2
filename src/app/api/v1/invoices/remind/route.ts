import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight, withReachShown } from "@/lib/field-sight"
import { loadWhomToRemind, reminderStatuses } from "@/lib/invoices/whatsapp/bulk"
import { remindOfMany } from "@/lib/invoices/remind"

/** «Kimə xatırladaq?»: the late invoices nobody was reminded of today, how each would go and who has already answered. With `ids` — how the reminders just sent stand. */
export const GET = withRlsAuth("invoices", "write", async (req, { orgId, role }) => {
  const ids = req.nextUrl.searchParams.get("ids")?.split(",").filter(Boolean).slice(0, 100)
  if (ids?.length) return NextResponse.json({ success: true, data: { statuses: await reminderStatuses(orgId, ids) } })
  return NextResponse.json({ success: true, // The screen asks whether there is an address at all, so a hidden one leaves its place.
    data: withReachShown(await fieldSight(orgId, role), await loadWhomToRemind(orgId), "•••") })
})

const schema = z.object({ invoiceIds: z.array(z.string().min(1).max(64)).min(1).max(100) }).strict()

/** A reminder to the customer of each, in WhatsApp or by letter: who was written to today is left out, and what did not go is named. */
export const POST = withRlsAuth("invoices", "write", async (req, { orgId, userId }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Name the invoices" }, { status: 400 })
  try {
    const outcome = await remindOfMany(orgId, parsed.data.invoiceIds, userId)
    if (outcome.sent === 0 && outcome.failed[0]?.code === "MAIL_NOT_CONNECTED") return NextResponse.json({ error: "The company has no mail connected", code: "MAIL_NOT_CONNECTED" }, { status: 422 })
    return NextResponse.json({ success: true, data: outcome })
  } catch (error) {
    console.error("[invoices/remind]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
