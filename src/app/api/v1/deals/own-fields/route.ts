import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { ownFieldsForReader } from "@/lib/custom-fields/own-fields-access"

/** The organisation's own fields of a deal, for everyone who reads deals (src/lib/custom-fields/own-fields-access.ts). */
export const GET = withRls(async (_req, { orgId, session }) => {
  try {
    return NextResponse.json({ success: true, data: await ownFieldsForReader(orgId, session, "deal") })
  } catch (error) {
    console.error("[deals own-fields GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
