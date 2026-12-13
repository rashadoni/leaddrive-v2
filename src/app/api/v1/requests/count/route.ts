/** How many requests wait for this person's decision — the figure beside «Sorğular» in the menu. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { waitingRequests } from "@/lib/requests/view"
import { requestReader } from "@/lib/requests/server"

export const GET = withRlsAuth("requests", "read", async (_req, auth) => {
  const waiting = await prisma.approvalRequest.count({ where: await waitingRequests(requestReader(auth), new Date()) })
  return NextResponse.json({ success: true, data: { waiting } })
})
