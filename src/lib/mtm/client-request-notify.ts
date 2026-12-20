import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { locationRequestReviewers } from "@/lib/mtm/customer-location-request-notify"
import { contactCreateRequestReviewerCards } from "@/lib/mtm/contact-create-request-notify"
import { readAgentRequestNotifyRoles } from "@/lib/mtm/agent-request-recipients"
import { MTM_TEAM_MESSAGES_PUSH_CHANNEL, notifyAgents } from "@/lib/mtm/push-notify"
import { pushConfigured } from "@/lib/mtm/push-send"
import {
  MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_KIND,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_KIND,
  clientRequestNotificationText,
  type ContactChangeKind,
} from "@/lib/mtm/client-request-notification"

export type ClientRequestEvent =
  | { kind: "contactChange"; requestId: string; contactId: string; doctorName: string; change: ContactChangeKind }
  | { kind: "customerCreate"; requestId: string; placeName: string }

/**
 * Tells the people who decide that an agent asked to change a doctor or to add
 * a client place: a row in the CRM bell with a browser push for every login of
 * a ticked role that has the agent in scope, and a push to the field app of
 * every such card — the same people and the same channels as a new-doctor
 * request (contact-create-request-notify.ts), chosen by the company's «who is
 * told of agents' requests» (agent-request-notify-roles.ts).
 *
 * Call after the request has been saved, inside the tenant scope of the request
 * that saved it. Never throws: a notification that could not go out must not
 * cost the agent his request. One bell row per person per request.
 */
export async function notifyClientRequestReviewers(
  input: { organizationId: string; requestedByAgentId: string; event: ClientRequestEvent },
  deps: { notify?: typeof notifyAgents; configured?: boolean } = {},
): Promise<{ web: number; phones: number }> {
  let web = 0
  let phones = 0
  const { event } = input
  try {
    const roles = await readAgentRequestNotifyRoles(input.organizationId)
    const scope = { organizationId: input.organizationId, requestedByAgentId: input.requestedByAgentId, roles }
    const [reviewers, agent] = await Promise.all([
      locationRequestReviewers(scope),
      prisma.mtmAgent.findFirst({
        where: { id: input.requestedByAgentId, organizationId: input.organizationId },
        select: { name: true },
      }) as Promise<{ name: string | null } | null>,
    ])
    const agentName = agent?.name ?? ""
    const textFor = (language: string | null) => clientRequestNotificationText(
      language,
      event.kind === "contactChange"
        ? { kind: "contactChange", agentName, doctorName: event.doctorName, change: event.change }
        : { kind: "customerCreate", agentName, placeName: event.placeName },
    )
    const entity = event.kind === "contactChange"
      ? { entityType: MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY, entityId: event.contactId, kind: MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_KIND }
      : { entityType: MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY, entityId: event.requestId, kind: MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_KIND }

    for (const reviewer of reviewers) {
      const words = textFor(reviewer.preferredLanguage)
      const row = await createNotification({
        organizationId: input.organizationId,
        userId: reviewer.userId,
        type: "info",
        title: words.title,
        message: words.message,
        entityType: entity.entityType,
        entityId: entity.entityId,
        push: true,
        kind: entity.kind,
        idempotencyKey: `${entity.kind}:${event.requestId}`,
      })
      if (row) web += 1
    }

    if (deps.configured ?? pushConfigured()) {
      const cards = await contactCreateRequestReviewerCards(scope)
      const language = new Map(reviewers.map((reviewer) => [reviewer.userId, reviewer.preferredLanguage]))
      const byLanguage = new Map<string, string[]>()
      for (const card of cards) {
        const locale = (card.userId ? language.get(card.userId) : null) ?? "az"
        byLanguage.set(locale, [...(byLanguage.get(locale) ?? []), card.id])
      }
      const notify = deps.notify ?? notifyAgents
      for (const [locale, agentIds] of byLanguage) {
        const words = textFor(locale)
        await notify({
          client: prisma,
          organizationId: input.organizationId,
          agentIds,
          title: words.title,
          body: words.message,
          data: { target: "Approvals", channel: MTM_TEAM_MESSAGES_PUSH_CHANNEL, requestId: event.requestId, kind: event.kind === "contactChange" ? "contactChangeRequest" : "customerCreateRequest" },
          channelId: MTM_TEAM_MESSAGES_PUSH_CHANNEL,
        })
        phones += agentIds.length
      }
    }
  } catch (error) {
    console.warn("[MTM/client-request] reviewers were not notified", error)
  }
  return { web, phones }
}
