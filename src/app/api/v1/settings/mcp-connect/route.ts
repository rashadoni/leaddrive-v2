import { NextResponse } from "next/server"
import { logAudit, prisma } from "@/lib/prisma"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { isAdmin, type Role } from "@/lib/permissions"
import { moduleRecordFromOrgFields } from "@/lib/modules"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { MCP_FEATURE, mcpResource, mcpTurnedOn } from "@/lib/mcp/config"
import { listConnections } from "@/lib/mcp/connections"

const denied = () => NextResponse.json({ error: "Forbidden", code: "ADMIN_ONLY" }, { status: 403 })

async function companyOf(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { features: true, modules: true, settings: true } })
  return { opened: !!org && moduleRecordFromOrgFields(org)[MCP_FEATURE] === true, enabled: mcpTurnedOn(org?.settings) }
}

export const GET = withRlsSessionAuth(async (_req, auth) => {
  if (!isAdmin(auth.role as Role)) return denied()
  const company = await companyOf(auth.orgId)
  return NextResponse.json({ data: { ...company, address: mcpResource(), connections: await listConnections(auth.orgId) } })
})

export const PUT = withRlsSessionAuth(async (req, auth) => {
  if (!isAdmin(auth.role as Role)) return denied()
  const body = await readJsonRequestWithinLimit(req, 1024)
  const enabled = body.ok && body.value && typeof body.value === "object" ? (body.value as { enabled?: unknown }).enabled : undefined
  if (typeof enabled !== "boolean") return NextResponse.json({ error: "Bad request" }, { status: 400 })
  const company = await companyOf(auth.orgId)
  if (!company.opened) return NextResponse.json({ error: "Not opened", code: "NOT_OPENED" }, { status: 409 })
  // One key of a JSON many pages save: merged in the database, never read, changed and written back.
  await prisma.$executeRaw`
    UPDATE organizations SET settings = jsonb_set(COALESCE(settings::jsonb, '{}'::jsonb), '{mcpConnect}', jsonb_build_object('enabled', ${enabled}::boolean)), "updatedAt" = NOW()
    WHERE id = ${auth.orgId}`
  if (company.enabled !== enabled) {
    await logAudit(auth.orgId, enabled ? "mcp_turned_on" : "mcp_turned_off", "organization", auth.orgId, "MCP Connect", { userId: auth.userId })
  }
  return NextResponse.json({ data: { enabled } })
})
