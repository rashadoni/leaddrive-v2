/**
 * «Клиент без ответа N минут» — the pass over the database (rules: unanswered-alert.ts).
 *
 * Rides the minute tick of `/api/cron/commitment-escalation` (no crontab line of its own), inside
 * `runWithRlsBypass` and that tick's job lease. For every organization that switched the alert on:
 *
 *   1. open conversations with something recent — a message within the look-back, or a first notice
 *      whose second rung may be coming due — and their messages back to EPISODE_MAX_AGE_MS;
 *   2. the waiting episode of each (the first live customer message after the last answer) and the
 *      rung that is due;
 *   3. closed hours hold a notice, they do not lose it: the conversation is left unclaimed, and the
 *      first pass after opening announces it — together with the others that waited, as one line;
 *   4. the episode is CLAIMED on the conversation (compare-and-set on the three `unansweredAlert*`
 *      columns) in the same transaction as the bell rows, so two passes, a retry or a re-run announce
 *      one episode once per rung; a push leaves after the commit.
 *
 * Every minute looks back only as far as a notice can newly come due (`narrowWindowMs`); every fifth
 * minute looks back the whole EPISODE_MAX_AGE_MS — that is the pass that finds what closed hours or a
 * stopped job held.
 *
 * Who is told: the people the organization chose (else its managers and administrators), working,
 * with Omni-Channel open to them, and only about conversations on pages they may see — a count never
 * includes a page hidden from its reader. Nobody to tell — nothing is claimed.
 */

import { createHash } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import {
  customerUnansweredNotice,
  customersUnansweredNotice,
  customersWroteOffHoursNotice,
} from "@/lib/notifications/crm-notice-text"
import {
  evaluateBusinessHours,
  normalizeBusinessHoursChannelType,
  pageBusinessHoursKey,
  type BusinessHoursConfig,
} from "@/lib/inbox/business-hours"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { userOpensModule } from "@/lib/user-module-access"
import {
  EPISODE_MAX_AGE_MS,
  UNANSWERED_SETTINGS_KEY,
  dueLevel,
  narrowWindowMs,
  noticesForPerson,
  readUnansweredAlertSettings,
  waitedMinutes,
  waitingEpisode,
  type AlertMessage,
  type DueConversation,
  type UnansweredAlertSettings,
} from "@/lib/inbox/unanswered-alert"
import {
  INBOX_UNANSWERED_NOTIFICATION_ENTITY,
  INBOX_UNANSWERED_NOTIFICATION_KIND,
  UNANSWERED_LIST_ID,
} from "@/lib/inbox/unanswered-alert-notification"

const CONVERSATIONS_PER_ORG = 500
const MESSAGES_PER_ORG = 20_000
/** Roles told when the organization named nobody. */
const DEFAULT_ROLES = new Set(["admin", "manager", "superadmin"])

export type UnansweredAlertRun = {
  organizations: number
  scanned: number
  /** Conversations announced on the first rung. */
  told: number
  /** Conversations announced to the second person. */
  second: number
  /** Due, but waiting for the company to open. */
  held: number
  failed: number
}

type ConversationRow = {
  id: string
  channelConfigId: string | null
  platform: string
  contactName: string
  assignedTo: string | null
  tags: string[]
  unansweredAlertMessageId: string | null
  unansweredAlertLevel: number | null
  unansweredAlertAt: Date | null
}

type Person = { id: string; role: string; hiddenModules: unknown; hiddenChannelConfigIds: string[] }

type Due = DueConversation & { customer: string; platform: string; assignedTo: string | null }

type PendingPush = { userId: string; title: string; message: string; entityId: string; notificationId: string }

/** Every fifth minute the pass looks back the whole way. */
export const isWidePassMinute = (now: Date): boolean => now.getUTCMinutes() % 5 === 2

const sees = (person: Person, channelConfigId: string | null): boolean =>
  person.role === "admin" || person.role === "superadmin" || !channelConfigId || !person.hiddenChannelConfigIds.includes(channelConfigId)

const isSpam = (tags: readonly string[]): boolean => tags.some((tag) => tag.trim().toLowerCase() === "spam")

function hoursFor(rows: readonly (BusinessHoursConfig & { channelType: string })[], platform: string, channelConfigId: string | null) {
  const pageKey = channelConfigId ? pageBusinessHoursKey(channelConfigId) : null
  const type = normalizeBusinessHoursChannelType(platform)
  return (pageKey ? rows.find((row) => row.channelType === pageKey) : undefined)
    ?? rows.find((row) => row.channelType === type)
    ?? rows.find((row) => row.channelType === "all")
    ?? null
}

const keyOf = (items: readonly DueConversation[]): string =>
  createHash("sha256").update(items.map((item) => `${item.conversationId}:${item.messageId}`).sort().join("|")).digest("hex")

export async function runUnansweredAlerts(now: Date = new Date(), opts: { wide?: boolean } = {}): Promise<UnansweredAlertRun> {
  const run: UnansweredAlertRun = { organizations: 0, scanned: 0, told: 0, second: 0, held: 0, failed: 0 }
  const organizations: Array<{ id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }> =
    await prisma.organization.findMany({
      where: { isActive: true, settings: { path: [UNANSWERED_SETTINGS_KEY, "enabled"], equals: true } },
      select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true },
    })
  const wide = opts.wide ?? isWidePassMinute(now)
  for (const organization of organizations) {
    const settings = readUnansweredAlertSettings(organization.settings)
    if (!settings.enabled || !orgFieldsHaveModule(organization, "omnichannel")) continue
    run.organizations += 1
    try {
      await runForOrganization(organization.id, settings, now, wide, run)
    } catch (error) {
      // One organization's failure costs the others nothing; its conversations stay unclaimed for the next minute.
      run.failed += 1
      console.error("[unanswered-alert] organization pass failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

async function runForOrganization(organizationId: string, settings: UnansweredAlertSettings, now: Date, wide: boolean, run: UnansweredAlertRun) {
  const lookBack = new Date(now.getTime() - (wide ? EPISODE_MAX_AGE_MS : narrowWindowMs(settings)))
  const secondLookBack = new Date(now.getTime() - ((settings.second?.afterMinutes ?? 0) + 10) * 60_000)
  const conversations: ConversationRow[] = await prisma.socialConversation.findMany({
    where: {
      organizationId,
      status: "open",
      deletedAt: null,
      AND: [
        { OR: [{ snoozedUntil: null }, { snoozedUntil: { lt: now } }] },
        {
          OR: [
            { lastMessageAt: { gte: lookBack } },
            ...(settings.second ? [{ unansweredAlertLevel: 1, unansweredAlertAt: { gte: wide ? lookBack : secondLookBack } }] : []),
          ],
        },
      ],
    },
    orderBy: { lastMessageAt: "desc" },
    take: CONVERSATIONS_PER_ORG,
    select: {
      id: true, channelConfigId: true, platform: true, contactName: true, assignedTo: true, tags: true,
      unansweredAlertMessageId: true, unansweredAlertLevel: true, unansweredAlertAt: true,
    },
  })
  const open = conversations.filter((conversation) => !isSpam(conversation.tags))
  run.scanned += open.length
  if (open.length === 0) return

  // Newest first, then turned round: if the cap ever cuts, it cuts the oldest. Losing an old message can only
  // make a wait look shorter; losing a new one would hide the answer and announce a customer who has one.
  const newestFirst: Array<AlertMessage & { conversationId: string | null }> = await prisma.channelMessage.findMany({
    where: {
      organizationId,
      conversationId: { in: open.map((conversation) => conversation.id) },
      createdAt: { gte: new Date(now.getTime() - EPISODE_MAX_AGE_MS) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MESSAGES_PER_ORG,
    select: {
      id: true, conversationId: true, direction: true, body: true, status: true, messageType: true,
      metadata: true, createdAt: true, historyImportedAt: true,
    },
  })
  const byConversation = new Map<string, AlertMessage[]>()
  for (const message of newestFirst.reverse()) {
    if (!message.conversationId) continue
    const list = byConversation.get(message.conversationId)
    if (list) list.push(message)
    else byConversation.set(message.conversationId, [message])
  }

  const hours: Array<BusinessHoursConfig & { channelType: string }> = settings.onlyBusinessHours
    ? await prisma.businessHours.findMany({ where: { organizationId } })
    : []
  const since = settings.enabledAt ? new Date(settings.enabledAt) : null
  const first: Due[] = []
  const second: Due[] = []
  for (const conversation of open) {
    const episode = waitingEpisode(byConversation.get(conversation.id) ?? [], { aiCounts: settings.aiCounts, since })
    if (!episode) continue
    const level = dueLevel(
      episode,
      { messageId: conversation.unansweredAlertMessageId, level: conversation.unansweredAlertLevel, at: conversation.unansweredAlertAt },
      settings,
      now,
    )
    if (level === 0) continue
    let offHours = false
    if (settings.onlyBusinessHours) {
      const config = hoursFor(hours, conversation.platform, conversation.channelConfigId)
      if (!evaluateBusinessHours(config, now).open) {
        run.held += 1
        continue
      }
      const cameDue = new Date(episode.since.getTime() + settings.minutes * 60_000)
      offHours = level === 1 && !evaluateBusinessHours(config, cameDue).open
    }
    const due: Due = {
      conversationId: conversation.id,
      messageId: episode.messageId,
      channelConfigId: conversation.channelConfigId,
      minutes: waitedMinutes(episode, now),
      offHours,
      customer: conversation.contactName,
      platform: conversation.platform,
      assignedTo: conversation.assignedTo,
    }
    if (level === 1) first.push(due)
    else second.push(due)
  }
  if (first.length === 0 && second.length === 0) return

  const people: Person[] = (await prisma.user.findMany({
    where: { organizationId, isActive: true, role: { not: "reviewer" } },
    select: { id: true, role: true, hiddenModules: true, hiddenChannelConfigIds: true },
  })).filter((person: Person) => userOpensModule(person, "omnichannel"))
  const chosen = settings.people.length > 0
    ? people.filter((person) => settings.people.includes(person.id))
    : people.filter((person) => DEFAULT_ROLES.has(person.role))
  const secondPerson = settings.second ? people.find((person) => person.id === settings.second?.userId) ?? null : null

  const ownerIds = [...new Set([...first, ...second].map((due) => due.assignedTo).filter((id): id is string => !!id))]
  const owners = new Map<string, string>(
    ownerIds.length === 0 ? [] : (await prisma.user.findMany({
      where: { organizationId, id: { in: ownerIds } },
      select: { id: true, name: true },
    })).map((owner: { id: string; name: string | null }) => [owner.id, (owner.name ?? "").trim()] as [string, string]),
  )
  const ownerOf = (due: Due): string | null => (due.assignedTo ? owners.get(due.assignedTo) || null : null)
  // Read before the transaction: a language that could not be read must not cost the claim.
  const languageOf = await readersLanguages(organizationId, [...chosen.map((person) => person.id), ...(secondPerson ? [secondPerson.id] : [])])

  const told = first.filter((due) => chosen.some((person) => sees(person, due.channelConfigId)))
  if (told.length > 0) {
    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const claimed: Due[] = []
      for (const due of told) {
        const claim = await tx.socialConversation.updateMany({
          where: {
            id: due.conversationId,
            organizationId,
            status: "open",
            deletedAt: null,
            OR: [{ unansweredAlertMessageId: null }, { unansweredAlertMessageId: { not: due.messageId } }],
          },
          data: { unansweredAlertMessageId: due.messageId, unansweredAlertLevel: 1, unansweredAlertAt: now },
        })
        if (claim.count === 1) claimed.push(due)
      }
      const pending: PendingPush[] = []
      for (const person of chosen) {
        const mine = claimed.filter((due) => sees(person, due.channelConfigId))
        for (const notice of noticesForPerson(mine)) {
          const language = languageOf(person.id)
          let text: { title: string; message: string }
          let entityId = UNANSWERED_LIST_ID
          let key: string
          if (notice.type === "one") {
            const one = notice.item
            text = customerUnansweredNotice({ minutes: one.minutes, customer: one.customer, channel: one.platform, owner: ownerOf(one), again: false })(language)
            entityId = one.conversationId
            key = `${one.conversationId}:${one.messageId}:1`
          } else if (notice.type === "many") {
            text = customersUnansweredNotice({ count: notice.items.length, minutes: settings.minutes })(language)
            key = `many:${keyOf(notice.items)}`
          } else {
            text = customersWroteOffHoursNotice({ count: notice.items.length })(language)
            key = `off_hours:${keyOf(notice.items)}`
          }
          const row = await write(tx, { organizationId, userId: person.id, text, entityId, key })
          if (row) pending.push(row)
        }
      }
      return { pending, claimed: claimed.length }
    }, { timeout: 20_000 })
    run.told += outcome.claimed
    if (settings.push) await deliver(organizationId, outcome.pending)
  }

  for (const due of second) {
    if (!secondPerson || !sees(secondPerson, due.channelConfigId)) continue
    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const claim = await tx.socialConversation.updateMany({
        where: {
          id: due.conversationId, organizationId, status: "open", deletedAt: null,
          unansweredAlertMessageId: due.messageId, unansweredAlertLevel: 1,
        },
        data: { unansweredAlertLevel: 2, unansweredAlertAt: now },
      })
      if (claim.count !== 1) return null
      const text = customerUnansweredNotice({ minutes: due.minutes, customer: due.customer, channel: due.platform, owner: ownerOf(due), again: true })
      return { push: await write(tx, { organizationId, userId: secondPerson.id, text: text(languageOf(secondPerson.id)), entityId: due.conversationId, key: `${due.conversationId}:${due.messageId}:2` }) }
    })
    if (!outcome) continue
    run.second += 1
    if (outcome.push && settings.push) await deliver(organizationId, [outcome.push])
  }
}

/** One bell row inside the claiming transaction. Null — the row was already there (a retry): no second push. */
async function write(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; userId: string; text: { title: string; message: string }; entityId: string; key: string },
): Promise<PendingPush | null> {
  const row = await createNotification({
    organizationId: input.organizationId,
    userId: input.userId,
    type: "warning",
    title: input.text.title,
    message: input.text.message,
    entityType: INBOX_UNANSWERED_NOTIFICATION_ENTITY,
    entityId: input.entityId,
    kind: INBOX_UNANSWERED_NOTIFICATION_KIND,
    push: false,
    idempotencyKey: `inbox-unanswered:v1:${input.key}`,
    client: tx,
  })
  // A notice that could not be written rolls the claim back: the next minute tries again.
  if (!row) throw new Error("unanswered_alert_notification_not_persisted")
  if ("createdNow" in row && row.createdNow !== true) return null
  return { userId: input.userId, title: input.text.title, message: input.text.message, entityId: input.entityId, notificationId: row.id }
}

/** A push leaves the building and cannot join the commit; the bell row is the durable part. */
async function deliver(organizationId: string, pushes: readonly PendingPush[]) {
  await Promise.all(pushes.map((push) => deliverNotificationPush({
    organizationId,
    userId: push.userId,
    title: push.title,
    message: push.message,
    entityType: INBOX_UNANSWERED_NOTIFICATION_ENTITY,
    entityId: push.entityId,
    kind: INBOX_UNANSWERED_NOTIFICATION_KIND,
    notificationId: push.notificationId,
  }).catch(() => undefined)))
}
