import { z } from "zod"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { requireMobilePermission } from "@/lib/mtm/mobile-capabilities"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { describeDoctorMatches, loadContactPool, rankContactDuplicates } from "@/lib/mtm/contact-create-request"
import { assignmentDay } from "@/lib/mtm/doctor-pending"

const bodySchema = z.object({
  displayName: z.string().trim().min(2).max(160),
  specialtyName: z.string().trim().max(160).nullable().optional(),
  phone: z.string().trim().max(64).nullable().optional(),
})

/**
 * «Bu həkim deyil?» — asked before a new doctor is sent (2026-12-29). The
 * doctor works from the moment the request leaves the phone, so a doctor the
 * base already has would come in twice; the agent sees who is alike first and
 * takes that doctor («Bu odur») instead of a second card.
 *
 * Names, specialty and clinics only: the agent is not shown another doctor's
 * number nor which colleague has him. `mine` — already in this agent's list.
 */
export const POST = withMobileRls(async (req, auth) => {
  const permission = requireMobilePermission(auth, "ROUTE_EXECUTE")
  if (permission) return permission
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor?.agentId || actor.role !== "AGENT" || actor.agentId !== auth.agentId) {
    return NextResponse.json({ error: "Forbidden", code: "MTM_ROUTE_FIELD_AGENT_REQUIRED" }, { status: 403 })
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request" }, { status: 400 })
  }
  const ranked = rankContactDuplicates(parsed.data, await loadContactPool(prisma as never, auth.orgId))
  const matches = await describeDoctorMatches(prisma as never, auth.orgId, ranked)
  const day = assignmentDay()
  const mine = new Set(
    matches.length
      ? (await prisma.mtmContactAgentAssignment.findMany({
          where: {
            organizationId: auth.orgId,
            agentId: actor.agentId,
            contactId: { in: matches.map((match) => match.id) },
            deletedAt: null,
            effectiveFrom: { lte: day },
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: day } }],
          },
          select: { contactId: true },
        }) as Array<{ contactId: string }>).map((row) => row.contactId)
      : [],
  )
  return NextResponse.json({
    success: true,
    data: {
      doctors: matches.map((match) => ({
        id: match.id,
        displayName: match.displayName,
        specialtyName: match.specialtyName,
        clinics: match.clinics,
        exact: match.exact,
        mine: mine.has(match.id),
      })),
    },
  })
}, { requiredCapability: "route-field" })
