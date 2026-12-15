/** DELETE — a statement uploaded by mistake, with its lines, while none of them is decided. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bankRefused } from "@/lib/finance/bank-statement/http"
import { deleteStatement } from "@/lib/finance/bank-statement/store"

type RouteContext = { params: Promise<{ id: string }> }

export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    await deleteStatement(orgId, userId || null, id)
    return NextResponse.json({ data: { success: true } })
  } catch (error) {
    return bankRefused(error)
  }
})
