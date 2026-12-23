import { NextResponse } from "next/server"
import { logAudit, prisma } from "@/lib/prisma"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { isAdmin, type Role } from "@/lib/permissions"
import { moduleRecordFromOrgFields } from "@/lib/modules"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { MCP_FEATURE, mcpResource, mcpTurnedOn, mcpWritesOn } from "@/lib/mcp/config"
import { listConnections } from "@/lib/mcp/connections"

const denied = () => NextResponse.json({ error: "Forbidden", code: "ADMIN_ONLY" }, { status: 403 })

async function companyOf(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { features: true, modules: true, settings: true } })
  return { opened: !!org && moduleRecordFromOrgFields(org)[MCP_FEATURE] === true, enabled: mcpTurnedOn(org?.settings), write: mcpWritesOn(org?.settings) }
}

export const GET = withRlsSessionAuth(async (_req, auth) => {
  if (!isAdmin(auth.role as Role)) return denied()
  const company = await companyOf(auth.orgId)
  return NextResponse.json({ data: { ...company, address: mcpResource(), connections: await listConnections(auth.orgId) } })
})

export const PUT = withRlsSessionAuth(async (req, auth) => {
  if (!isAdmin(auth.role as Role)) return denied()
  const body = await readJsonRequestWithinLimit(req, 1024)
  const sent = body.ok && body.value && typeof body.value === "object" ? body.value as { enabled?: unknown; write?: unknown } : {}
  if (typeof sent.enabled !== "boolean" || (sent.write !== undefined && typeof sent.write !== "boolean")) return NextResponse.json({ error: "Bad request" }, { status: 400 })
  const company = await companyOf(auth.orgId)
  if (!company.opened) return NextResponse.json({ error: "Not opened", code: "NOT_OPENED" }, { status: 409 })
  // Writing never stands without the first switch, and turning that one off and on again does not bring it back.
  const next = { enabled: sent.enabled, write: sent.enabled && (sent.write ?? company.write) }
  // One key of a JSON many pages save: merged in the database, never read, changed and written back.
  await prisma.$executeRaw`
    UPDATE organizations SET settings = jsonb_set(COALESCE(settings::jsonb, '{}'::jsonb), '{mcpConnect}', ${JSON.stringify(next)}::jsonb), "updatedAt" = NOW()
    WHERE id = ${auth.orgId}`
  if (company.enabled !== next.enabled) {
    await logAudit(auth.orgId, next.enabled ? "mcp_turned_on" : "mcp_turned_off", "organization", auth.orgId, "MCP Connect", { userId: auth.userId })
  }
  if (company.write !== next.write) {
    await logAudit(auth.orgId, next.write ? "mcp_write_on" : "mcp_write_off", "organization", auth.orgId, "MCP Connect", { userId: auth.userId })
  }
  return NextResponse.json({ data: next })
})
