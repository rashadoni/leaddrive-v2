/** How much waits for this person's decision, here and in the other sections — the figure beside «Sorğular» in the menu. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { waitingRequests } from "@/lib/requests/view"
import { requestReader } from "@/lib/requests/server"
import { waitingElsewhere } from "@/lib/requests/elsewhere"

export const GET = withRlsAuth("requests", "read", async (_req, auth) => {
  const [own, elsewhere] = await Promise.all([
    waitingRequests(requestReader(auth), new Date()).then((where) => prisma.approvalRequest.count({ where })),
    waitingElsewhere(auth),
  ])
  return NextResponse.json({ success: true, data: { waiting: own + elsewhere.length } })
})
