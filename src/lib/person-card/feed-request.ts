/** The question both histories take — `?group=…&before=<ISO>` — and the organisation's day a chat is folded by. */
import { NextResponse, type NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { dayIn } from "@/lib/cpq/client-quote"
import { reportingZone } from "@/lib/crm-metrics"
import { organizationTimezone, screenLocale } from "@/lib/ticketing/customer-locale"
import { FEED_GROUPS, type FeedGroup, type FeedOptions, type FeedPage } from "./feed"

export async function answerFeed(req: NextRequest, orgId: string, read: (options: FeedOptions) => Promise<FeedPage | null>): Promise<NextResponse> {
  const query = new URL(req.url).searchParams
  const group = query.get("group")
  if (group && !(FEED_GROUPS as readonly string[]).includes(group)) return NextResponse.json({ error: "Unknown group" }, { status: 400 })
  const before = query.get("before") ? new Date(query.get("before")!) : null
  if (before && Number.isNaN(before.getTime())) return NextResponse.json({ error: "Invalid before" }, { status: 400 })
  const organization = (await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } })) as { settings: unknown } | null
  const zone = reportingZone(null, organizationTimezone(organization?.settings))
  const page = await read({ group: group as FeedGroup | null, before, locale: screenLocale(req.cookies.get("NEXT_LOCALE")?.value, organization?.settings), day: (iso) => dayIn(new Date(iso), zone) })
  if (!page) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: page })
}
