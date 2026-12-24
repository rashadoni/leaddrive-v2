import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { cardViewer } from "@/lib/person-card/viewer"
import { readSurveyResults } from "@/lib/surveys/results"
import { screenLocale } from "@/lib/ticketing/customer-locale"

/** The answers' screen in one request (src/lib/surveys/results.ts): figures, topics, and every answer with its person. Reads only. */
export const GET = withRlsAuth("campaigns", "read", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const organization = (await prisma.organization.findFirst({ where: { id: auth.orgId }, select: { settings: true } })) as { settings: unknown } | null
  const results = await readSurveyResults(await cardViewer(auth), id, { locale: screenLocale(req.cookies.get("NEXT_LOCALE")?.value, organization?.settings) })
  if (!results) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: results })
})
