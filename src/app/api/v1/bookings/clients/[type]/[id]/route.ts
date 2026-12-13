import { NextRequest, NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess } from "@/lib/booking/access"
import { checkPermission, type Role } from "@/lib/permissions"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { bookingClientCard, clientSight, updateBookingClient } from "@/lib/booking/clients"
import type { BookingClientType } from "@/lib/booking/client-match"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { bookingClientResponse, clientBodySchema } from "../../respond"

type Params = { params: Promise<{ type: string; id: string }> }
const TYPES: BookingClientType[] = ["contact", "lead"]

/** One client of «Müştərilər»: their card, the meetings of theirs this person may see, and the note. */
export const GET = withRlsAuth("bookings", "read", async (_req: NextRequest, auth, { params }: Params) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  const { type, id } = await params
  const kind = TYPES.find((value) => value === type)
  if (!kind) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  const card = await bookingClientCard(access, {
    type: kind,
    id,
    sight: await clientSight(auth.orgId, auth.role, customerPhonesHiddenFrom(auth) || access.phoneRestricted),
    permits: (resource, action) => checkPermission(auth.role, resource, action),
  })
  if (!card) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  return NextResponse.json({ success: true, data: card }, { headers: { "Cache-Control": "private, no-store" } })
})

/** «Изменить»: what the card's own command allows this person to write. */
export const PATCH = withRlsAuth("bookings", "write", async (req: NextRequest, auth, { params }: Params) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  const { type, id } = await params
  const kind = TYPES.find((value) => value === type)
  if (!kind) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  const parsed = clientBodySchema.partial().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid client", code: "INVALID" }, { status: 400 })
  const actor = createRestActorContext({ organizationId: auth.orgId, userId: auth.userId, role: auth.role as Role })
  const sight = await clientSight(auth.orgId, auth.role, customerPhonesHiddenFrom(auth) || access.phoneRestricted)
  return bookingClientResponse(await updateBookingClient(access, actor, sight, {
    ...parsed.data,
    type: kind,
    id,
    permits: (resource, action) => checkPermission(auth.role, resource, action),
  }), 200)
})
