import { NextResponse, type NextRequest } from "next/server"

import { PHONE_ORDER_SORTS, listPhoneOrders, phoneOrdersEnabled, type PhoneOrderSort } from "@/lib/pharmacy-orders/orders"
import { withRlsAuth } from "@/lib/with-rls"

const STATUSES = new Set(["pending_review", "confirmed", "rejected"])
const SOURCES = new Set(["phone", "whatsapp", "agent"])
const SORTS = new Set<string>(PHONE_ORDER_SORTS)

/**
 * Orders the AI took on a call or in WhatsApp and orders of the field agents, newest first. `source` keeps one of the three, `q` searches
 * (number, pharmacy, product), `sort` + `dir` order the list; `more` — the list stopped at its limit.
 */
export const GET = withRlsAuth("deals", "read", async (req: NextRequest, auth) => {
  if (!(await phoneOrdersEnabled(auth.orgId))) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const param = (name: string) => req.nextUrl.searchParams.get(name)
  const status = param("status"), source = param("source"), sort = param("sort"), direction = param("dir")
  const { orders, more } = await listPhoneOrders(auth.orgId, {
    status: status && STATUSES.has(status) ? status : undefined,
    source: source && SOURCES.has(source) ? source : undefined,
    search: param("q") ?? undefined,
    sort: sort && SORTS.has(sort) ? sort as PhoneOrderSort : undefined,
    direction: direction === "asc" || direction === "desc" ? direction : undefined,
  })
  return NextResponse.json({ data: orders, more })
})
