import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readFollowUpResults } from "@/lib/inbox/follow-ups-results"

/**
 * What the reminders of «Susan müştərilər» did in the last 30 days (src/lib/inbox/follow-ups-results):
 * how many customers a reminder went to, how many wrote within 48 hours after it, how many tasks went to
 * employees instead, and what did not go and why. Read by whoever reads the rule itself.
 */
export const GET = withRlsAuth("settings", "read", async (_req, auth) => {
  return NextResponse.json({ data: await readFollowUpResults(auth.orgId, new Date()) })
})
