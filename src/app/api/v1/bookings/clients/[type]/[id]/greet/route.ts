import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess } from "@/lib/booking/access"
import { markBookingClientGreeted } from "@/lib/booking/clients"

type Params = { params: Promise<{ type: string; id: string }> }

/**
 * «Təbrik et» was pressed: WhatsApp opened with the text, and colleagues see the client is greeted.
 * `DELETE` takes the mark back — the window was closed without sending.
 */
const mark = (greeted: boolean) => withRlsAuth("bookings", "write", async (_req, auth, { params }: Params) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  const { type, id } = await params
  if (type !== "contact" || !(await markBookingClientGreeted(access, id, greeted))) {
    return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  }
  return NextResponse.json({ success: true })
})

export const POST = mark(true)
export const DELETE = mark(false)
