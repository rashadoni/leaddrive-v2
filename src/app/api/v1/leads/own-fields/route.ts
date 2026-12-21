import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { ownFieldsForReader } from "@/lib/custom-fields/own-fields-access"

/** The organisation's own fields of a lead, for everyone who reads leads (src/lib/custom-fields/own-fields-access.ts). */
export const GET = withRlsAuth("leads", "read", async (_req, auth) => {
  try {
    return NextResponse.json({ success: true, data: await ownFieldsForReader(auth.orgId, auth, "lead") })
  } catch (error) {
    console.error("[leads own-fields GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
