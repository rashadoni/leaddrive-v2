import { NextResponse } from "next/server"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { isAdmin, type Role } from "@/lib/permissions"
import { endConnectionOf } from "@/lib/mcp/connections"

type RouteContext = { params: Promise<{ id: string }> }

export const DELETE = withRlsSessionAuth<RouteContext>(async (_req, auth, { params }) => {
  if (!isAdmin(auth.role as Role)) return NextResponse.json({ error: "Forbidden", code: "ADMIN_ONLY" }, { status: 403 })
  const { id } = await params
  return await endConnectionOf(auth.orgId, id, auth.userId)
    ? NextResponse.json({ data: { ended: true } })
    : NextResponse.json({ error: "Not found" }, { status: 404 })
})
