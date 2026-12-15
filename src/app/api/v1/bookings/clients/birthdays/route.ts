import { NextResponse } from "next/server"
import { z } from "zod"
import { bookingDb as prisma } from "@/lib/booking/db"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess } from "@/lib/booking/access"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { clientSight } from "@/lib/booking/clients"
import { bookingBirthdayBoard } from "@/lib/booking/birthdays"
import { BIRTHDAY_GREETING_SETTING, GREETING_MAX } from "@/lib/booking/birthday-greeting"

/** «Ad günləri»: this person's clients whose birthday comes within a week, and the text they are wished with. */
export const GET = withRlsAuth("bookings", "read", async (_req, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  const sight = await clientSight(auth.orgId, auth.role, customerPhonesHiddenFrom(auth) || access.phoneRestricted)
  return NextResponse.json({ success: true, data: await bookingBirthdayBoard(access, sight) }, { headers: { "Cache-Control": "private, no-store" } })
})

const body = z.object({ text: z.string().trim().max(GREETING_MAX) })

/**
 * The organisation's own greeting; an empty one goes back to ours. Administrator only: it is what every
 * client of the organisation reads, the gift included. One key of `settings`, set in place.
 */
export const PUT = withRlsAuth("bookings", "write", async (req, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  if (!access.administrator) return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  const parsed = body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid", code: "INVALID" }, { status: 400 })
  await prisma.$executeRawUnsafe(
    `UPDATE organizations SET settings = jsonb_set(COALESCE(settings::jsonb, '{}'::jsonb), '{${BIRTHDAY_GREETING_SETTING}}', $2::jsonb) WHERE id = $1`,
    auth.orgId, JSON.stringify({ text: parsed.data.text || null }),
  )
  const sight = await clientSight(auth.orgId, auth.role, customerPhonesHiddenFrom(auth) || access.phoneRestricted)
  return NextResponse.json({ success: true, data: await bookingBirthdayBoard(access, sight) })
})
