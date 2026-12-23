import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { createEventSchema, readEventTimes } from "@/lib/events/event-input"
import { loadOrganizationZone } from "@/lib/ticketing/customer-locale"

export const GET = withRlsAuth("events", "read", async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const search = searchParams.get("search") || ""
  const status = searchParams.get("status") || ""
  const page = parseInt(searchParams.get("page") || "1")
  const limit = parseInt(searchParams.get("limit") || "50")
  if (isNaN(page) || isNaN(limit) || page < 1 || limit < 1 || limit > 200) {
    return NextResponse.json({ error: "Invalid page or limit" }, { status: 400 })
  }

  const found: Prisma.EventWhereInput = { organizationId: orgId, ...(search ? { name: { contains: search, mode: "insensitive" } } : {}) }
  const where: Prisma.EventWhereInput = status ? { ...found, status } : found

  const [events, total, byStatus] = await Promise.all([
    prisma.event.findMany({ where, orderBy: { startDate: "desc" }, skip: (page - 1) * limit, take: limit }),
    prisma.event.count({ where }),
    // The tiles and the filter buttons count every event, not the ones the chosen filter left on the screen.
    prisma.event.groupBy({ by: ["status"], where: found, _count: { _all: true } }),
  ])
  const statusCounts = Object.fromEntries(byStatus.map((row) => [row.status, row._count._all]))

  return NextResponse.json({ success: true, data: { events, total, page, limit, statusCounts } })
})

export const POST = withRlsAuth("events", "write", async (req, auth) => {
  const orgId = auth.orgId
  const parsed = createEventSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  // Org-validate the campaign link (a cross-org campaignId must not attach).
  if (parsed.data.campaignId) {
    const camp = await prisma.campaign.findFirst({ where: { id: parsed.data.campaignId, organizationId: orgId }, select: { id: true } })
    if (!camp) return NextResponse.json({ error: "Invalid campaignId" }, { status: 400 })
  }

  const read = readEventTimes(parsed.data, await loadOrganizationZone(orgId))
  if ("problem" in read) return NextResponse.json(read.problem, { status: 400 })

  const event = await prisma.event.create({
    data: {
      ...parsed.data,
      organizationId: orgId,
      createdBy: auth.userId || undefined,
      startDate: read.times.startDate!,
      endDate: read.times.endDate ?? undefined,
    },
  })

  return NextResponse.json({ success: true, data: event }, { status: 201 })
})
