/**
 * «Susan müştərilər» — the pass over the database (rules: follow-ups.ts).
 *
 * Rides the tick of `/api/cron/commitment-escalation` every tenth minute, after the answer and under a
 * lease of its own (follow-ups-tick.ts), inside `runWithRlsBypass`. For every organization whose rule is
 * switched on, inside its sending hours:
 *
 *   1. ONE query finds the silent conversations: open, on a ticked channel, whose newest message —
 *      reminders, failed sends and imported history aside — is ours, where the customer has written at
 *      least once, and whose reminders of this silence have not ended (`silentConversations`);
 *   2. the step that is due is worked out from our answer's time and the reminders already sent;
 *   3. what happens to it is decided — a message, a task to the employee who holds the conversation, what is
 *      ticked for a step past Meta's window (a paid template, a task), or nothing and why (`decide`);
 *   4. the reminder is CLAIMED: the conversation row is locked, the silence is read again by the very
 *      same query, and the unique run row is written — all in one transaction, before anything leaves.
 *      Two passes at once, a retry or a re-run give the customer one message;
 *   5. right before the send the silence is read once more: a customer who answered in that second gets
 *      no reminder, and the run says so.
 *
 * What did not go is not tried again: the run row stays with its reason, and the reminders of that
 * silence end there. Only what can change by itself is left unclaimed and looked at again on the next
 * pass — the night, «AI rejimi» switched off, a snoozed conversation, a disconnected page.
 */

import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { taskNotificationText } from "@/lib/tasks/task-notification-text"
import { dealStageRule, openDealWhere, type DealStageRule } from "@/lib/crm-metrics"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { userOpensModule } from "@/lib/user-module-access"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { META_OUTSIDE_WINDOW } from "@/lib/inbox/meta-reply-window"
import { readReplyHoldSetting } from "@/lib/inbox/whatsapp-reply-hold"
import { sendConversationReply, type ConversationReplyChannel } from "@/lib/inbox/send-conversation-reply"
import { silentCustomerTaskNotice } from "@/lib/inbox/follow-ups-words"
import {
  CLOSED_CUSTOMER_STAGES,
  DEAL_STOP_DAYS,
  FOLLOW_UPS_SETTINGS_KEY,
  STEP_GAP_MIN_MINUTES,
  TEMPLATE_LIMIT_DAYS,
  TEMPLATES_PER_CUSTOMER,
  dueStep,
  followUpLanguage,
  followUpText,
  isOurAnswer,
  lateAction,
  lateOnFor,
  readFollowUpRule,
  saysNotInterested,
  silenceHorizonMs,
  stepCannotGo,
  windowOpen,
  withinSendHours,
  type DueStep,
  type FollowUpChannel,
  type FollowUpLanguage,
  type FollowUpRule,
  type RunReason,
  type RunStatus,
  type SentStep,
} from "@/lib/inbox/follow-ups"
import { LIVE_INBOUND, utc } from "@/lib/inbox/follow-ups-sql"
import { languageOfTemplate, pickTemplateLanguage, templateGoesByItself, templateValues, type StoredTemplate } from "@/lib/inbox/follow-ups-template"

/** Silent conversations looked at for one organization in one pass, the longest-silent first. */
const SILENT_PER_ORG = 400
/** Reminders and tasks one organization gets out of one pass; the rest go on the next, ten minutes later. */
const ACTIONS_PER_ORG = 60
const ORGANIZATIONS_PER_RUN = 200
/** The lease is ten minutes; a pass that is still working after this leaves the rest to the next one. */
const RUN_BUDGET_MS = 4 * 60_000
const DEFAULT_ZONE = "Asia/Baku"
const DAY_MS = 24 * 60 * 60 * 1000

export type FollowUpRun = {
  organizations: number
  /** Organizations whose sending hours are closed now: their reminders wait for the morning. */
  held: number
  /** Silent conversations with reminders still to come. */
  silent: number
  sent: number
  tasks: number
  /** Reminders that will not go, each with its reason on the run row. */
  skipped: number
  failed: number
}

/**
 * Seams for the tests, at the two moments a customer's reply can still land: after the pass found the
 * silence and before it claims the reminder (`found`), and between the claim and the send (`claimed`).
 */
export type FollowUpHooks = {
  found?: (run: { conversationId: string; step: number }) => Promise<void> | void
  claimed?: (run: { conversationId: string; step: number }) => Promise<void> | void
}

type Db = Pick<Prisma.TransactionClient, "$queryRaw">

type SilentRow = {
  id: string
  platform: string
  externalId: string
  channelConfigId: string | null
  contactId: string | null
  contactName: string
  assignedTo: string | null
  customerStage: string | null
  tags: string[] | null
  metadata: unknown
  /** Our newest message: the answer the silence began with. */
  lastId: string
  lastAt: Date
  lastStatus: string | null
  lastMeta: unknown
  /** The customer's newest message, older than ours. */
  inboundAt: Date
  inboundBody: string | null
  inboundMeta: unknown
}

type SilenceQuery = {
  organizationId: string
  channels: readonly string[]
  now: Date
  /** Our answers older than this are past every step. */
  floor: Date
  /** Nothing is due sooner than this after the newest message. */
  ceiling: Date
  steps: number
  /** One conversation, read again under its lock or right before the send. */
  conversationId?: string
  /** Before the send our own claim is already there: the runs of this silence are not asked. */
  ignoreRuns?: boolean
}

/**
 * The silent conversations of one organization — the one definition of a silence the whole pass uses:
 * the first look, the re-read under the lock and the look right before the send are this query.
 */
async function silentConversations(db: Db, query: SilenceQuery): Promise<SilentRow[]> {
  if (query.channels.length === 0) return []
  return db.$queryRaw<SilentRow[]>(Prisma.sql`
    SELECT c.id, c.platform, c."externalId", c."channelConfigId", c."contactId", c."contactName", c."assignedTo",
           c."customerStage", c.tags, c.metadata,
           l.id AS "lastId", l."createdAt" AS "lastAt", l.status AS "lastStatus", l.metadata AS "lastMeta",
           i."createdAt" AS "inboundAt", i.body AS "inboundBody", i.metadata AS "inboundMeta"
    FROM social_conversations c
    JOIN LATERAL (
      SELECT m.id, m.direction, m."createdAt", m.status, m.metadata
      FROM channel_messages m
      WHERE m."conversationId" = c.id
        AND NOT (m.metadata @> '{"followUp": true}'::jsonb)
        AND ((m.direction = 'outbound' AND m.status IS DISTINCT FROM 'failed') OR (${LIVE_INBOUND}))
      ORDER BY m."createdAt" DESC, m.id DESC
      LIMIT 1
    ) l ON true
    JOIN LATERAL (
      SELECT m."createdAt", m.body, m.metadata
      FROM channel_messages m
      WHERE m."conversationId" = c.id AND ${LIVE_INBOUND}
      ORDER BY m."createdAt" DESC, m.id DESC
      LIMIT 1
    ) i ON true
    WHERE c."organizationId" = ${query.organizationId}
      AND c."deletedAt" IS NULL
      AND c.status = 'open'
      AND c."autoReplyOffAt" IS NULL
      AND (c."snoozedUntil" IS NULL OR c."snoozedUntil" < ${utc(query.now)})
      AND c.platform IN (${Prisma.join([...query.channels])})
      ${query.conversationId
        ? Prisma.sql`AND c.id = ${query.conversationId}`
        : Prisma.sql`AND c."lastMessageAt" >= ${utc(query.floor)} AND c."lastMessageAt" <= ${utc(query.ceiling)}`}
      AND l.direction = 'outbound'
      AND l."createdAt" >= ${utc(query.floor)}
      ${query.ignoreRuns ? Prisma.empty : Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM inbox_follow_up_runs r
        WHERE r."conversationId" = c.id AND r."anchorMessageId" = l.id
          AND (r.status <> 'sent' OR r.kind = 'task' OR r.step >= ${query.steps})
      )`}
    ORDER BY l."createdAt" ASC, c.id ASC
    LIMIT ${SILENT_PER_ORG}
  `)
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const isSpam = (tags: readonly string[] | null): boolean => (tags ?? []).some((tag) => tag.trim().toLowerCase() === "spam")

type Decision =
  | { kind: "skip"; reason: RunReason }
  | { kind: "task"; assignee: string; because: "holder" | "window" }
  | { kind: "send"; text: string; language: FollowUpLanguage }
  | { kind: "template"; template: { name: string; language: string; values: string[] }; language: FollowUpLanguage | null }

type Person = { id: string; role: string; hiddenModules: unknown; hiddenChannelConfigIds: string[] }

type OrganizationPass = {
  organizationId: string
  rule: FollowUpRule
  query: Omit<SilenceQuery, "conversationId" | "ignoreRuns">
  now: Date
  /** The organization's connected pages, by id. */
  pages: Map<string, { channelType: string; settings: unknown }>
  stages: () => Promise<DealStageRule>
  /** Everybody who works here, by id. */
  working: () => Promise<Map<string, Person>>
  hooks: FollowUpHooks
}

const once = <T,>(load: () => Promise<T>): (() => Promise<T>) => {
  let loaded: Promise<T> | null = null
  return () => (loaded ??= load())
}

export async function runFollowUps(now: Date = new Date(), hooks: FollowUpHooks = {}): Promise<FollowUpRun> {
  const run: FollowUpRun = { organizations: 0, held: 0, silent: 0, sent: 0, tasks: 0, skipped: 0, failed: 0 }
  const began = Date.now()
  const organizations: Array<{ id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }> =
    await prisma.organization.findMany({
      where: { isActive: true, settings: { path: [FOLLOW_UPS_SETTINGS_KEY, "enabled"], equals: true } },
      select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true },
      orderBy: { id: "asc" },
      take: ORGANIZATIONS_PER_RUN,
    })
  for (const organization of organizations) {
    if (Date.now() - began > RUN_BUDGET_MS) break
    const rule = readFollowUpRule(organization.settings)
    const channels = Object.keys(rule.channels)
    if (!rule.enabled || channels.length === 0 || !orgFieldsHaveModule(organization, "omnichannel")) continue
    run.organizations += 1
    if (!withinSendHours(rule, now, organizationTimezone(organization.settings) ?? DEFAULT_ZONE)) {
      run.held += 1
      continue
    }
    try {
      await runForOrganization(organization.id, rule, now, hooks, run, began)
    } catch (error) {
      // One organization's failure costs the others nothing; what it did not claim, the next pass finds.
      run.failed += 1
      console.error("[inbox-follow-ups] organization pass failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

async function runForOrganization(organizationId: string, rule: FollowUpRule, now: Date, hooks: FollowUpHooks, run: FollowUpRun, began: number) {
  const query: OrganizationPass["query"] = {
    organizationId,
    channels: Object.keys(rule.channels),
    now,
    floor: new Date(now.getTime() - silenceHorizonMs(rule)),
    ceiling: new Date(now.getTime() - STEP_GAP_MIN_MINUTES * 60_000),
    steps: rule.steps.length,
  }
  const silent = await silentConversations(prisma, query)
  run.silent += silent.length
  if (silent.length === 0) return

  const sentRows: Array<{ conversationId: string; anchorMessageId: string; step: number; settledAt: Date | null; createdAt: Date }> =
    await prisma.inboxFollowUpRun.findMany({
      where: { organizationId, conversationId: { in: silent.map((row) => row.id) }, status: "sent", kind: { not: "task" } },
      select: { conversationId: true, anchorMessageId: true, step: true, settledAt: true, createdAt: true },
    })
  const sentOf = new Map<string, SentStep[]>()
  for (const row of sentRows) {
    const key = `${row.conversationId}:${row.anchorMessageId}`
    const list = sentOf.get(key) ?? []
    list.push({ step: row.step, at: row.settledAt ?? row.createdAt })
    sentOf.set(key, list)
  }

  const pass: OrganizationPass = {
    organizationId,
    rule,
    query,
    now,
    pages: new Map(),
    stages: once(() => dealStageRule(organizationId)),
    working: once(async () => new Map<string, Person>((await prisma.user.findMany({
      where: { organizationId, isActive: true, role: { not: "reviewer" } },
      select: { id: true, role: true, hiddenModules: true, hiddenChannelConfigIds: true },
    })).map((person: Person) => [person.id, person]))),
    hooks,
  }
  const pages: Array<{ id: string; channelType: string; settings: unknown }> = await prisma.channelConfig.findMany({
    where: { organizationId, isActive: true },
    select: { id: true, channelType: true, settings: true },
  })
  for (const page of pages) pass.pages.set(page.id, page)

  let acted = 0
  for (const row of silent) {
    if (acted >= ACTIONS_PER_ORG || Date.now() - began > RUN_BUDGET_MS) break
    const lateOn = lateOnFor(rule, row.lastAt)
    const lastInbound = { createdAt: row.inboundAt, metadata: row.inboundMeta }
    const due = dueStep({
      anchorAt: row.lastAt,
      sent: sentOf.get(`${row.id}:${row.lastId}`) ?? [],
      steps: rule.steps,
      now,
      cannotGo: (step, at) => stepCannotGo({ step, channel: row.platform, lastInbound, at, lateOn }),
    })
    if (!due) continue
    try {
      if (await remind(pass, row, due, run)) acted += 1
    } catch (error) {
      // One conversation must never stop the pass.
      run.failed += 1
      console.error("[inbox-follow-ups] conversation failed", error instanceof Error ? error.name : typeof error)
    }
  }
}

/** One due reminder of one silent conversation. True — a run row was written. */
async function remind(pass: OrganizationPass, row: SilentRow, due: DueStep, run: FollowUpRun): Promise<boolean> {
  const channel = row.platform as FollowUpChannel
  // A silence that began before the channel was switched on is not reminded, ever.
  const since = pass.rule.channels[channel]
  if (!since || row.lastAt.getTime() < Date.parse(since)) return false
  if (isSpam(row.tags)) return false
  // Our last word has to be an answer: a campaign, an away text or the AI handing over is not one.
  if (!isOurAnswer({ direction: "outbound", status: row.lastStatus, metadata: row.lastMeta })) return false
  // A page that was disconnected, and a number whose owner said «a person answers here, full stop».
  const page = row.channelConfigId ? pass.pages.get(row.channelConfigId) : null
  if (row.channelConfigId && !page) return false
  if (page && channel === "whatsapp" && readReplyHoldSetting(page.settings) === "always") return false

  await pass.hooks.found?.({ conversationId: row.id, step: due.step })
  const decision = await decide(pass, row, due)
  const runId = await claim(pass, row, due, decision)
  if (!runId) return false

  if (decision.kind === "skip") {
    run.skipped += 1
    return true
  }
  if (decision.kind === "task") {
    const taskId = await giveTask(pass, row, decision).catch((error: unknown) => {
      console.error("[inbox-follow-ups] task not created", error instanceof Error ? error.name : typeof error)
      return null
    })
    if (taskId) {
      await settle(runId, "sent", null, { taskId })
      run.tasks += 1
    } else {
      await settle(runId, "failed", "task_failed")
      run.failed += 1
    }
    return true
  }

  await pass.hooks.claimed?.({ conversationId: row.id, step: due.step })
  // The last look before the irreversible part: the customer may have answered, somebody may have
  // switched «AI rejimi» off or closed the conversation since the claim.
  const still = await silentConversations(prisma, { ...pass.query, conversationId: row.id, ignoreRuns: true })
  if (still.length !== 1 || still[0].lastId !== row.lastId) {
    await settle(runId, "skipped", "customer_replied")
    run.skipped += 1
    return true
  }

  const result = await sendConversationReply({
    organizationId: pass.organizationId,
    channel: channel as ConversationReplyChannel,
    to: row.externalId,
    body: decision.kind === "send" ? decision.text : "",
    // Past Meta's window: the approved template of the number the customer wrote to. The sender reads it
    // once more, refuses one that is no longer approved, and keeps in the thread the words the customer got.
    ...(decision.kind === "template" ? { template: decision.template } : {}),
    contactId: row.contactId,
    conversationId: row.id,
    channelConfigId: row.channelConfigId,
    // Not `autoReply`: the keyword bot reads that mark as «a bot answered within five minutes» and
    // would then leave the customer's reply to this very reminder unanswered.
    extraMetadata: { followUp: true, followUpRunId: runId, followUpStep: due.step },
    ...(channel === "tiktok"
      ? {
          deliveryIdempotency: {
            source: "flow" as const,
            key: createHash("sha256").update(`inbox-follow-up:v1\0${pass.organizationId}\0${row.id}\0${row.lastId}\0${due.step}`).digest("hex"),
          },
        }
      : {}),
  })
  if (result.success) {
    await settle(runId, "sent", null, { messageId: result.data.id })
    run.sent += 1
  } else if (result.deliveryUnknown) {
    await settle(runId, "unknown", "send_unknown")
    run.failed += 1
  } else {
    const closed = result.error === META_OUTSIDE_WINDOW || result.error === "outside_window_no_template"
    await settle(runId, closed ? "skipped" : "failed", closed ? "outside_window" : "send_failed")
    if (closed) run.skipped += 1
    else run.failed += 1
  }
  return true
}

/** What happens to this reminder. Reads only; nothing is written until the claim. */
async function decide(pass: OrganizationPass, row: SilentRow, due: DueStep): Promise<Decision> {
  const { organizationId, rule, now } = pass
  const channel = row.platform
  const skip = (reason: RunReason): Decision => ({ kind: "skip", reason })

  if (due.late) return skip("too_late")
  if (saysNotInterested(row.inboundBody)) return skip("customer_declined")
  if (row.customerStage && CLOSED_CUSTOMER_STAGES.has(row.customerStage)) return skip("stage_closed")

  // STOP, and a channel the customer turned off on the card.
  if (channel === "whatsapp" && record(row.metadata).whatsappOptedOut === true) return skip("refused")
  if (row.contactId && (channel === "whatsapp" || channel === "telegram")) {
    const refusal = await prisma.channelPreference.findFirst({
      where: { organizationId, contactId: row.contactId, channel, isOptedIn: false },
      select: { id: true },
    })
    if (refusal) return skip("refused")
  }

  if (rule.stops.deal && row.contactId) {
    const stages = await pass.stages()
    if (stages.closed.length > 0) {
      const inPlay = await prisma.deal.findFirst({
        where: { organizationId, contactId: row.contactId, ...openDealWhere(stages) },
        select: { id: true },
      })
      if (!inPlay) {
        const recently = new Date(now.getTime() - DEAL_STOP_DAYS * DAY_MS)
        const closed = await prisma.deal.findFirst({
          where: {
            organizationId,
            contactId: row.contactId,
            stage: { in: [...stages.closed] },
            // A deal nobody moved stands on its stage since it was created.
            OR: [{ stageChangedAt: { gte: recently } }, { stageChangedAt: null, createdAt: { gte: recently } }],
          },
          select: { id: true },
        })
        if (closed) return skip("deal_closed")
      }
    }
  }

  if (rule.stops.otherChannel) {
    const others: Array<{ id: string }> = row.contactId
      ? await prisma.socialConversation.findMany({
          where: { organizationId, contactId: row.contactId, id: { not: row.id }, deletedAt: null },
          select: { id: true },
          orderBy: { lastMessageAt: "desc" },
          take: 20,
        })
      : []
    if (others.length > 0) {
      const wrote = await prisma.channelMessage.findFirst({
        where: {
          organizationId,
          conversationId: { in: others.map((other) => other.id) },
          direction: "inbound",
          historyImportedAt: null,
          createdAt: { gt: row.lastAt },
        },
        select: { id: true },
      })
      if (wrote) return skip("answered_elsewhere")
    }
    // The customer called, or picked up when we did.
    const called = await prisma.callLog.findFirst({
      where: {
        organizationId,
        createdAt: { gt: row.lastAt },
        AND: [
          { OR: [...(row.contactId ? [{ contactId: row.contactId }] : []), { conversationId: { in: [row.id, ...others.map((other) => other.id)] } }] },
          { OR: [{ direction: "inbound" }, { wasAnswered: true }] },
        ],
      },
      select: { id: true },
    })
    if (called) return skip("answered_elsewhere")
  }

  // An employee holds the conversation: the reminder is theirs to make.
  if (rule.stops.staff && row.assignedTo && (await pass.working()).has(row.assignedTo)) {
    return { kind: "task", assignee: row.assignedTo, because: "holder" }
  }

  if (!windowOpen(channel, { createdAt: row.inboundAt, metadata: row.inboundMeta }, now)) return decideLate(pass, row, due)
  if (!row.externalId.trim()) return skip("no_address")

  const step = rule.steps[due.step - 1]
  const language = followUpLanguage(step, row.inboundBody)
  const text = followUpText(step, language, await customerName(organizationId, row, step.text[language] || step.text.az))
  if (!text) return skip("send_failed")
  return { kind: "send", text, language }
}

/** Free words no longer go: what is ticked on this step for that, or nothing and why. */
async function decideLate(pass: OrganizationPass, row: SilentRow, due: DueStep): Promise<Decision> {
  const step = pass.rule.steps[due.step - 1]
  const action = lateOnFor(pass.rule, row.lastAt) ? lateAction(step, row.platform) : null
  if (!action) return { kind: "skip", reason: "outside_window" }

  if (action === "template") {
    if (!row.externalId.trim()) return { kind: "skip", reason: "no_address" }
    const template = await approvedTemplate(pass, row, step.late?.template ?? "")
    if (template) {
      // Two paid reminders in thirty days, however many silences. A person is not sent after a
      // customer the rule has already written to twice: that is the limit's whole point.
      if ((await templatesSentTo(pass, row)) >= TEMPLATES_PER_CUSTOMER) return { kind: "skip", reason: "template_limit" }
      const name = await customerName(pass.organizationId, row, template.bodyText ?? "")
      return {
        kind: "template",
        template: { name: template.name, language: template.language, values: templateValues(template, name) },
        language: languageOfTemplate(template.language),
      }
    }
    if (!step.late?.task) return { kind: "skip", reason: "no_template" }
  }
  const assignee = await taskPerson(pass, row)
  return assignee ? { kind: "task", assignee, because: "window" } : { kind: "skip", reason: "outside_window" }
}

/** The step's template as it is approved for the number the customer wrote to, in the customer's language. */
async function approvedTemplate(pass: OrganizationPass, row: SilentRow, name: string): Promise<StoredTemplate | null> {
  if (!row.channelConfigId || !name) return null
  const stored: StoredTemplate[] = await prisma.whatsAppTemplate.findMany({
    where: { organizationId: pass.organizationId, channelConfigId: row.channelConfigId, name, status: "APPROVED" },
    select: { name: true, language: true, category: true, bodyText: true, headerType: true, headerText: true, footerText: true, variables: true, buttons: true },
    orderBy: { language: "asc" },
  })
  return pickTemplateLanguage(stored.filter(templateGoesByItself), row.inboundBody)
}

/** Paid reminders this customer has had lately. One number of a customer is one conversation, whichever of ours they wrote to. */
const templatesSentTo = (pass: OrganizationPass, row: SilentRow): Promise<number> => prisma.inboxFollowUpRun.count({
  where: {
    organizationId: pass.organizationId, conversationId: row.id, kind: "template", status: { in: ["claimed", "sent", "unknown"] },
    createdAt: { gte: new Date(pass.now.getTime() - TEMPLATE_LIMIT_DAYS * DAY_MS) },
  },
})

/**
 * Who writes by hand: the employee who holds the conversation, the owner of the customer's open deal, else the
 * one of the people named in the rule who has had the fewest such tasks. A named person is asked only about a
 * page they may see. Null — nobody.
 */
async function taskPerson(pass: OrganizationPass, row: SilentRow): Promise<string | null> {
  const { organizationId } = pass
  const working = await pass.working()
  if (row.assignedTo && working.has(row.assignedTo)) return row.assignedTo
  if (row.contactId) {
    const deal: { assignedTo: string | null } | null = await prisma.deal.findFirst({
      where: { organizationId, contactId: row.contactId, assignedTo: { in: [...working.keys()] }, ...openDealWhere(await pass.stages()) },
      select: { assignedTo: true },
      orderBy: { updatedAt: "desc" },
    })
    if (deal?.assignedTo) return deal.assignedTo
  }
  const named = pass.rule.taskPeople.filter((id) => {
    const person = working.get(id)
    if (!person || !userOpensModule(person, "omnichannel")) return false
    return person.role === "admin" || person.role === "superadmin" || !row.channelConfigId || !person.hiddenChannelConfigIds.includes(row.channelConfigId)
  })
  if (named.length < 2) return named[0] ?? null
  const since = new Date(pass.now.getTime() - TEMPLATE_LIMIT_DAYS * DAY_MS)
  const had: Array<{ id: string; n: number }> = await prisma.$queryRaw(Prisma.sql`
    SELECT t."assignedTo" AS id, count(*)::int AS n
    FROM inbox_follow_up_runs r
    JOIN tasks t ON t.id = r."taskId"
    WHERE r."organizationId" = ${organizationId} AND r.kind = 'task' AND r.status = 'sent' AND r."createdAt" >= ${utc(since)}
      AND t."assignedTo" IN (${Prisma.join(named)})
    GROUP BY t."assignedTo"
  `)
  const count = new Map(had.map((person) => [person.id, person.n]))
  return named.reduce((best, id) => ((count.get(id) ?? 0) < (count.get(best) ?? 0) ? id : best))
}

/** The name the customer is addressed by: the card's, else the one the channel gave. Read only when the text uses it. */
async function customerName(organizationId: string, row: SilentRow, template: string): Promise<string | null> {
  if (!template.includes("{{")) return null
  if (row.contactId) {
    const contact: { fullName: string | null } | null = await prisma.contact
      .findFirst({ where: { id: row.contactId, organizationId }, select: { fullName: true } })
      .catch(() => null)
    if (contact?.fullName?.trim()) return contact.fullName.trim()
  }
  return row.contactName.trim() || null
}

const isUniqueViolation = (error: unknown): boolean => (error as { code?: string } | null)?.code === "P2002"

/**
 * The claim: the conversation row is locked, the silence is read again by the same query, and the run row
 * of this silence and step is written. Null — the silence is no longer what it was, or another pass has it.
 */
async function claim(pass: OrganizationPass, row: SilentRow, due: DueStep, decision: Decision): Promise<string | null> {
  const id = randomUUID()
  const skipped = decision.kind === "skip"
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM social_conversations WHERE id = ${row.id} AND "organizationId" = ${pass.organizationId} FOR UPDATE`)
      if (locked.length !== 1) return null
      const again = await silentConversations(tx, { ...pass.query, conversationId: row.id })
      if (again.length !== 1 || again[0].lastId !== row.lastId) return null
      await tx.inboxFollowUpRun.create({
        data: {
          id,
          organizationId: pass.organizationId,
          conversationId: row.id,
          anchorMessageId: row.lastId,
          step: due.step,
          kind: decision.kind === "task" || decision.kind === "template" ? decision.kind : "text",
          status: skipped ? "skipped" : "claimed",
          reason: skipped ? decision.reason : null,
          channel: row.platform,
          language: decision.kind === "send" || decision.kind === "template" ? decision.language : null,
          dueAt: due.dueAt,
          settledAt: skipped ? pass.now : null,
        },
      })
      return id
    }, { timeout: 15_000 })
  } catch (error) {
    if (isUniqueViolation(error)) return null
    throw error
  }
}

async function settle(id: string, status: RunStatus, reason: RunReason | null, sent: { messageId?: string; taskId?: string } = {}) {
  await prisma.inboxFollowUpRun.updateMany({
    where: { id, status: "claimed" },
    data: { status, reason, settledAt: new Date(), ...sent },
  })
}

/** The task an employee gets instead of an automatic reminder. */
async function giveTask(pass: OrganizationPass, row: SilentRow, { assignee, because }: Extract<Decision, { kind: "task" }>): Promise<string> {
  const { organizationId, now } = pass
  const languageOf = await readersLanguages(organizationId, [assignee])
  const locale = languageOf(assignee)
  const words = silentCustomerTaskNotice({
    customer: row.contactName,
    channel: row.platform,
    minutes: Math.round((now.getTime() - row.lastAt.getTime()) / 60_000),
    because,
  })(locale)
  const task: { id: string; title: string } = await prisma.task.create({
    data: {
      organizationId,
      title: words.title.slice(0, 500),
      description: words.message,
      status: "pending",
      priority: "medium",
      assignedTo: assignee,
      dueDate: new Date(now.getTime() + DAY_MS),
      ...(row.contactId ? { relatedType: "contact", relatedId: row.contactId } : {}),
    },
    select: { id: true, title: true },
  })
  const text = taskNotificationText("assigned", locale, task)
  await createNotification({
    organizationId,
    userId: assignee,
    type: "info",
    title: text.title,
    message: text.message,
    entityType: "task",
    entityId: task.id,
    push: true,
    kind: "task.created",
  }).catch((error: unknown) => console.error("[inbox-follow-ups] task notice failed", error instanceof Error ? error.name : typeof error))
  return task.id
}
