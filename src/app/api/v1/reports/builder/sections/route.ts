import { NextResponse } from "next/server"
import { reportFailure, requestLocale } from "@/lib/reports/builder-route"
import { reportSections } from "@/lib/reports/sections"
import { withRls } from "@/lib/with-rls"

/** The sections and fields the builder offers this person, the company's own fields among them. */
export const GET = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    return NextResponse.json({ sections: await reportSections({ ...session, orgId }, requestLocale(req)) })
  } catch (error) {
    return reportFailure(error)
  }
})
