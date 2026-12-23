import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess } from "@/lib/booking/access"
import { dayAvailability } from "@/lib/booking/day-availability"
import { BookingCommandError } from "@/lib/booking/command-error"

const input = z.object({ pageId: z.string().min(1).max(64), hostId: z.string().max(64).optional(), bookingId: z.string().max(64).optional(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export const GET = withRlsAuth("bookings", "read", async (req: NextRequest, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  const parsed = input.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!parsed.success) return NextResponse.json({ code: "INVALID_INPUT" }, { status: 400 })
  if (parsed.data.bookingId && !parsed.data.hostId) return NextResponse.json({ code: "INVALID_INPUT" }, { status: 400 })
  try {
    return NextResponse.json({ success: true, data: await dayAvailability(access, parsed.data) }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    if (error instanceof BookingCommandError) return NextResponse.json({ code: error.code }, { status: error.status })
    throw error
  }
})
