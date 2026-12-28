import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { AGENT_REQUEST_KINDS, loadAgentRequests, mayReviewAgentRequests, type AgentRequestKind } from "@/lib/mtm/agent-requests"

/**
 * GET /api/v1/mtm/requests — «Sorğular»: every request agents of the reader's
 * line sent, in one list (owner 2026-12-28). Only reads; each kind is decided
 * by its own route. `status=open|decided`, `kind`, `agentId`, `q`, `days`.
 */
export const GET = withRouteFieldRlsAuth("read", async (req, auth) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!mayReviewAgentRequests(actor)) {
    return NextResponse.json({ error: "Forbidden", code: "MTM_ROUTE_SCOPE_DENIED" }, { status: 403 })
  }
  const params = new URL(req.url).searchParams
  const kind = params.get("kind")
  const days = Number(params.get("days"))
  const page = await loadAgentRequests(prisma, auth.orgId, actor, {
    status: params.get("status") === "decided" ? "decided" : "open",
    kind: (AGENT_REQUEST_KINDS as readonly string[]).includes(kind ?? "") ? kind as AgentRequestKind : null,
    agentId: params.get("agentId")?.trim() || null,
    q: params.get("q")?.slice(0, 120) ?? null,
    days: Number.isFinite(days) && days > 0 ? days : 30,
  })
  return NextResponse.json({ success: true, data: page }, { headers: { "Cache-Control": "no-store" } })
})
