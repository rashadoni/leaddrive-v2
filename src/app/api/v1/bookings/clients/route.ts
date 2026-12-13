import { NextRequest, NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess } from "@/lib/booking/access"
import { orgHasModule } from "@/lib/api-auth"
import { checkPermission, type Role } from "@/lib/permissions"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { CLIENT_SEARCH_LIMIT, CLIENT_SEARCH_MIN_CHARS, searchBookingClients, type BookingClientMatch } from "@/lib/booking/client-search"
import { clientSight, createBookingClient, listBookingClients, type BookingClientFilter } from "@/lib/booking/clients"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { bookingClientResponse, clientBodySchema } from "./respond"

const NO_STORE = { "Cache-Control": "private, no-store" }
const FILTERS: BookingClientFilter[] = ["all", "upcoming", "away"]

/**
 * GET — two readers of one path:
 *  - `?view=list` — «Müştərilər» (lib/booking/clients): every client this person may see, with the
 *    tiles, a search and a filter, counted over the whole list;
 *  - otherwise the staff booking panel's typeahead (`?q=`): the customers it offers while a name or a
 *    number is typed. It answers out of the CRM and Sales the way the command palette does — a person
 *    from whom CRM (or Sales) was hidden finds neither there — and always out of Meetings' own clients,
 *    so a salon without the CRM still finds the client who booked last week.
 */
export const GET = withRlsAuth("bookings", "read", async (req: NextRequest, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  const params = req.nextUrl.searchParams
  const phonesHidden = customerPhonesHiddenFrom(auth) || access.phoneRestricted
  const sight = await clientSight(auth.orgId, auth.role, phonesHidden)

  if (params.get("view") === "list") {
    const filter = FILTERS.find((value) => value === params.get("filter")) ?? "all"
    const offset = Number.parseInt(params.get("offset") ?? "0", 10)
    const data = await listBookingClients(access, {
      query: params.get("q") ?? "",
      filter,
      offset: Number.isFinite(offset) ? offset : 0,
      sight,
    })
    return NextResponse.json({
      success: true,
      data: { ...data, mayAdd: checkPermission(auth.role, "contacts", "write") },
    }, { headers: NO_STORE })
  }

  const hidden = new Set(auth.hiddenModules ?? [])
  const [crm, sales] = await Promise.all([
    hidden.has("crm") ? Promise.resolve(false) : orgHasModule(auth.orgId, "crm"),
    hidden.has("sales") ? Promise.resolve(false) : orgHasModule(auth.orgId, "sales"),
  ])
  const query = params.get("q") ?? ""
  const [found, own] = await Promise.all([
    searchBookingClients({
      orgId: auth.orgId,
      userId: auth.userId,
      role: auth.role,
      query,
      contacts: crm && checkPermission(auth.role, "contacts", "read"),
      leads: sales && checkPermission(auth.role, "leads", "read"),
      phonesHidden,
    }),
    query.trim().length >= CLIENT_SEARCH_MIN_CHARS
      ? listBookingClients(access, { query, limit: CLIENT_SEARCH_LIMIT, sight }).then((list) => list.items)
      : Promise.resolve([]),
  ])
  const seen = new Set(found.map((item) => `${item.type}:${item.id}`))
  const items: BookingClientMatch[] = [
    ...found,
    ...own
      // A meeting is filed on a record only by somebody who may read it (POST /bookings refuses the
      // rest), so a lead is not offered to a role without leads.
      .filter((client) => !seen.has(`${client.type}:${client.id}`) && checkPermission(auth.role, client.type === "contact" ? "contacts" : "leads", "read"))
      .map((client) => ({ type: client.type, id: client.id, name: client.name, phone: client.phone, email: client.email, subtitle: "" })),
  ].slice(0, CLIENT_SEARCH_LIMIT)

  return NextResponse.json({ success: true, data: { items } }, { headers: NO_STORE })
})

/** «Новый клиент»: a contact, unless somebody already holds the number. */
export const POST = withRlsAuth("bookings", "write", async (req: NextRequest, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  if (!checkPermission(auth.role, "contacts", "write")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  }
  const parsed = clientBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid client", code: "INVALID" }, { status: 400 })
  const actor = createRestActorContext({ organizationId: auth.orgId, userId: auth.userId, role: auth.role as Role })
  const sight = await clientSight(auth.orgId, auth.role, customerPhonesHiddenFrom(auth) || access.phoneRestricted)
  return bookingClientResponse(await createBookingClient(access, actor, sight, parsed.data), 201)
})
