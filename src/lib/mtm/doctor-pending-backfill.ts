import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { PendingDoctorRefusal, startPendingDoctor, type PendingRequest } from "@/lib/mtm/doctor-pending"

/**
 * Requests sent before 2026-12-29 did not write their doctor: he waited for the
 * manager, and the agent could not visit him. The owner, that day: «Да, заведи»
 * — the waiting ones get their doctor now, marked «Yoxlanılır», by the same
 * `startPendingDoctor` a new request runs, and the manager decides them as
 * before.
 *
 *   cron-trigger.sh "/api/cron/mtm-old-doctor-requests?org=<id>"          → counts only
 *   cron-trigger.sh "/api/cron/mtm-old-doctor-requests?org=<id>&apply=1"  → writes
 *
 * A request still waiting, without a doctor of its own and without a doctor of
 * the base named by the agent, whose agent still works. Each one in its own
 * transaction under the request's row lock, checked again there, so a repeat
 * (or a manager deciding at that minute) writes nothing twice.
 */

export type OldRequestOutcome = "started" | "would_start" | "agent_gone" | "clinic_gone" | "decided" | "has_doctor"

export type OldRequestsReport = {
  waiting: number
  outcomes: Record<OldRequestOutcome, number>
  requests: Array<{ requestId: string; outcome: OldRequestOutcome; contactId?: string }>
}

const REQUEST_SELECT = {
  id: true,
  organizationId: true,
  requestedByAgentId: true,
  displayName: true,
  specialtyName: true,
  phone: true,
  clinicName: true,
  address: true,
  notes: true,
  requestedCustomerId: true,
  placeLatitude: true,
  placeLongitude: true,
  existingContactId: true,
} as const

export async function startOldDoctorRequests(input: {
  organizationId: string
  apply: boolean
  limit: number
  now?: Date
}): Promise<OldRequestsReport> {
  const { organizationId, apply, limit } = input
  const now = input.now ?? new Date()
  return runWithTenant(organizationId, async () => {
    const written = await prisma.mtmContact.findMany({
      where: { organizationId, pendingRequestId: { not: null } },
      select: { pendingRequestId: true },
    }) as Array<{ pendingRequestId: string | null }>
    const withDoctor = new Set(written.map((row) => row.pendingRequestId).filter((id): id is string => Boolean(id)))
    const waiting = (await prisma.mtmContactCreateRequest.findMany({
      where: { organizationId, status: "SUBMITTED", existingContactId: null },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      select: { id: true },
    }) as Array<{ id: string }>).filter((row) => !withDoctor.has(row.id))

    const report: OldRequestsReport = {
      waiting: waiting.length,
      outcomes: { started: 0, would_start: 0, agent_gone: 0, clinic_gone: 0, decided: 0, has_doctor: 0 },
      requests: [],
    }
    for (const { id } of waiting.slice(0, limit)) {
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM mtm_contact_create_requests WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`
        const request = await tx.mtmContactCreateRequest.findFirst({
          where: { id, organizationId },
          select: { ...REQUEST_SELECT, status: true },
        }) as (PendingRequest & { status: string }) | null
        if (!request || request.status !== "SUBMITTED" || request.existingContactId) return { outcome: "decided" as const }
        const doctor = await tx.mtmContact.findFirst({ where: { organizationId, pendingRequestId: id }, select: { id: true } })
        if (doctor) return { outcome: "has_doctor" as const }
        const agent = await tx.mtmAgent.findFirst({
          where: { id: request.requestedByAgentId, organizationId, status: "ACTIVE", fieldDeletedAt: null },
          select: { id: true },
        })
        if (!agent) return { outcome: "agent_gone" as const }
        if (request.requestedCustomerId) {
          const clinic = await tx.mtmCustomer.findFirst({
            where: { id: request.requestedCustomerId, organizationId, deletedAt: null, objectType: { not: "DOCTOR" } },
            select: { id: true },
          })
          if (!clinic) return { outcome: "clinic_gone" as const }
        }
        if (!apply) return { outcome: "would_start" as const }
        const started = await startPendingDoctor(tx, request, now)
        await writeMtmAudit({
          organizationId,
          agentId: request.requestedByAgentId,
          action: "CONTACT_CREATE_REQUEST_STARTED",
          entity: "contact",
          entityId: started.contactId,
          newData: { requestId: id, kind: started.kind, backfill: "2026-12-29" },
        }, tx)
        return { outcome: "started" as const, contactId: started.contactId }
      }).catch((error: unknown) => {
        if (error instanceof PendingDoctorRefusal) return { outcome: "clinic_gone" as const }
        throw error
      })
      report.outcomes[result.outcome] += 1
      report.requests.push({ requestId: id, ...result })
    }
    return report
  })
}
