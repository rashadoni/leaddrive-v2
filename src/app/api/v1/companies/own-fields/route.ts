import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { ownFieldsForReader } from "@/lib/custom-fields/own-fields-access"

/** The organisation's own fields of a company, for everyone who reads companies (src/lib/custom-fields/own-fields-access.ts). */
export const GET = withRlsAuth("companies", "read", async (_req, auth) => {
  try {
    return NextResponse.json({ success: true, data: await ownFieldsForReader(auth.orgId, auth, "company") })
  } catch (error) {
    console.error("[companies own-fields GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
