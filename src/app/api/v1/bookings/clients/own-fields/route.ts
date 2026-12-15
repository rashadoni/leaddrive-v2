import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess } from "@/lib/booking/access"
import { ownFieldsForReader } from "@/lib/custom-fields/own-fields-access"

/**
 * The organisation's own contact fields, for the client form of Meetings. `/api/v1/contacts/own-fields`
 * answers only an organisation with CRM; a salon that bought Meetings alone fills them here.
 */
export const GET = withRlsAuth("bookings", "read", async (_req, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  return NextResponse.json({ success: true, data: await ownFieldsForReader(auth.orgId, auth, "contact") })
})
