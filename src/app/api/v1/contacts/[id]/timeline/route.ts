import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { dayIn } from "@/lib/cpq/client-quote"
import { reportingZone } from "@/lib/crm-metrics"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { FEED_GROUPS, readContactFeed, type FeedGroup } from "@/lib/person-card/feed"
import { cardViewer } from "@/lib/person-card/viewer"

/**
 * The contact's history, one page of it (src/lib/person-card/feed.ts): `?group=talk|sale|money|meet|review|note` keeps one
 * kind of rows, `?before=<ISO>` goes on from where the last page ended.
 */
export const GET = withRlsAuth("contacts", "read", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const query = new URL(req.url).searchParams
  const group = query.get("group")
  if (group && !(FEED_GROUPS as readonly string[]).includes(group)) return NextResponse.json({ error: "Unknown group" }, { status: 400 })
  const before = query.get("before") ? new Date(query.get("before")!) : null
  if (before && Number.isNaN(before.getTime())) return NextResponse.json({ error: "Invalid before" }, { status: 400 })
  const organization = (await prisma.organization.findFirst({ where: { id: auth.orgId }, select: { settings: true } })) as { settings: unknown } | null
  const zone = reportingZone(null, organizationTimezone(organization?.settings))
  const page = await readContactFeed(await cardViewer(auth), id, { group: group as FeedGroup | null, before, day: (iso) => dayIn(new Date(iso), zone) })
  if (!page) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: page })
})
