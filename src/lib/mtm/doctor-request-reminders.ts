import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { getMtmSettings } from "@/lib/mtm-settings"
import { locationRequestReviewers } from "@/lib/mtm/customer-location-request-notify"
import { readAgentRequestNotifyRoles } from "@/lib/mtm/agent-request-recipients"
import {
  MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_KIND,
  waitingDoctorRequestsText,
} from "@/lib/mtm/contact-create-request-notification"

/**
 * A new-doctor request that waits over two days asks again (2026-12-29). The
 * doctor already works meanwhile, so nothing stops — which is exactly why a
 * request could now be forgotten: once a morning, between 9 and 12 by the
 * company's clock, whoever may decide hears how many wait and how long the
 * oldest. One row per person per day, whatever the number of requests; each
 * request is counted again no sooner than the next day (`remindedAt`).
 */
export const WAITING_AFTER_MS = 2 * 86_400_000
const AGAIN_AFTER_MS = 20 * 3_600_000

/** The hour on the company's clock. */
export function companyHour(now: Date, timeZone: string): number {
  try {
    const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now)
    return Number(hour)
  } catch {
    return now.getUTCHours() + 4
  }
}

type WaitingRequest = { id: string; organizationId: string; requestedByAgentId: string; submittedAt: Date }

export async function remindWaitingDoctorRequests(now = new Date()): Promise<{ organizations: number; told: number }> {
  const waiting: WaitingRequest[] = await prisma.mtmContactCreateRequest.findMany({
    where: {
      status: { in: ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"] },
      submittedAt: { lte: new Date(now.getTime() - WAITING_AFTER_MS) },
      OR: [{ remindedAt: null }, { remindedAt: { lte: new Date(now.getTime() - AGAIN_AFTER_MS) } }],
    },
    select: { id: true, organizationId: true, requestedByAgentId: true, submittedAt: true },
    orderBy: { submittedAt: "asc" },
    take: 2000,
  })
  const byOrganization = new Map<string, WaitingRequest[]>()
  for (const request of waiting) byOrganization.set(request.organizationId, [...(byOrganization.get(request.organizationId) ?? []), request])

  let organizations = 0
  let told = 0
  for (const [organizationId, requests] of byOrganization) {
    const settings = await getMtmSettings(organizationId)
    const hour = companyHour(now, (settings as { timezone?: string }).timezone || "Asia/Baku")
    if (hour < 9 || hour >= 12) continue
    const roles = await readAgentRequestNotifyRoles(organizationId)
    const people = new Map<string, { language: string | null; count: number; oldest: Date }>()
    const agents = [...new Set(requests.map((request) => request.requestedByAgentId))]
    for (const agentId of agents) {
      const own = requests.filter((request) => request.requestedByAgentId === agentId)
      const reviewers = await locationRequestReviewers({ organizationId, requestedByAgentId: agentId, roles })
      for (const reviewer of reviewers) {
        const seen = people.get(reviewer.userId) ?? { language: reviewer.preferredLanguage, count: 0, oldest: own[0].submittedAt }
        seen.count += own.length
        if (own[0].submittedAt < seen.oldest) seen.oldest = own[0].submittedAt
        people.set(reviewer.userId, seen)
      }
    }
    const day = now.toISOString().slice(0, 10)
    for (const [userId, person] of people) {
      const words = waitingDoctorRequestsText(person.language, person.count, Math.floor((now.getTime() - person.oldest.getTime()) / 86_400_000))
      const row = await createNotification({
        organizationId,
        userId,
        type: "warning",
        title: words.title,
        message: words.message,
        entityType: MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY,
        entityId: `waiting-${day}`,
        push: true,
        kind: MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_KIND,
        idempotencyKey: `mtm-doctor-requests-waiting:${userId}:${day}`,
      }).catch((error) => {
        console.warn("[MTM/doctor-request-reminders] not told", error instanceof Error ? error.name : typeof error)
        return null
      })
      if (row) told += 1
    }
    await prisma.mtmContactCreateRequest.updateMany({
      where: { organizationId, id: { in: requests.map((request) => request.id) } },
      data: { remindedAt: now },
    })
    organizations += 1
  }
  return { organizations, told }
}
