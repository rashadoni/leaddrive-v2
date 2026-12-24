import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { screenLocale } from "@/lib/ticketing/customer-locale"
import { readContactCard } from "@/lib/person-card/read"
import { cardViewer } from "@/lib/person-card/viewer"

/**
 * The contact's card in one request (src/lib/person-card): what to do now, how things stand with the customer, his path,
 * and what the sections hold about him. Reads only; every action of the card goes to the section's own route.
 */
export const GET = withRlsAuth("contacts", "read", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const organization = (await prisma.organization.findFirst({ where: { id: auth.orgId }, select: { settings: true } })) as { settings: unknown } | null
  const card = await readContactCard(await cardViewer(auth), id, { locale: screenLocale(req.cookies.get("NEXT_LOCALE")?.value, organization?.settings) })
  if (!card) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: card })
})
