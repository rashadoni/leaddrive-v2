/**
 * What the card of a contact shows, read in one request (owner 2026-12-24, mock-up docs/mockups/contact-lead-cards).
 * The card made no request to deals, quotes, invoices, tasks, conversations, meetings, surveys or loyalty, though every
 * one of them keeps the contact.
 *
 * Every block is read with its own section's rule and nothing else: deals and tickets through the sharing rules, tasks
 * through the task list's own builder, conversations without the channels hidden from this person, meetings within the
 * coordinator's reach. A block the reader may not see is `null`. What the rows mean is in `model.ts`.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { buildTaskListWhere, parseTaskListFilters } from "@/lib/tasks/list-query"
import { hiddenChannelIdsFor, visibleChannelWhere } from "@/lib/inbox/channel-access"
import { EPISODE_MAX_AGE_MS, outboundKind, waitingEpisode, type AlertMessage } from "@/lib/inbox/unanswered-alert"
import { bookingAccessOf, bookingScope } from "@/lib/booking/access"
import { nextBirthday, readBirthday } from "@/lib/contacts/birthday"
import { dayIn, clientQuoteState } from "@/lib/cpq/client-quote"
import { dealStageRule, openTaskWhere, openTicketWhere, reportingZone, TASK_DONE_STATUSES } from "@/lib/crm-metrics"
import { organizationToday } from "@/lib/finance/today"
import { billedInvoices } from "@/lib/deals/deal-overview"
import { seedLanguage, shownTier } from "@/lib/loyalty/seed-texts"
import { shownStage } from "@/lib/ai/stage-labels"
import { scoreRange } from "@/lib/surveys/survey-texts"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import type { Locale } from "@/i18n/routing"
import {
  cardMood, cardPath, cardSteps, lastTouch, NEW_PERSON_DAYS,
  type CardContract, type CardConversation, type CardDeal, type CardInvoice, type CardLoyalty, type CardMeeting, type CardMoney, type CardQuote,
  type CardReview, type CardStep, type CardTask, type CardTicket, type CardTouch, type Mood, type PathPoint,
} from "./model"
import type { CardViewer } from "./viewer"

const DAY = 86_400_000
/** From the card a person answers in these; e-mail, SMS and the site's chat open in the inbox. */
const ANSWERED_HERE = new Set(["whatsapp", "telegram", "instagram", "facebook", "vkontakte", "tiktok"])
const MESSAGES_READ = 40
const MESSAGES_SHOWN = 3
const iso = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null)
const oneLine = (text: string | null | undefined, max = 280): string => {
  const line = (text ?? "").replace(/\s+/g, " ").trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

export interface PersonCard {
  contact: { id: string; name: string; createdAt: string }
  lastTouch: CardTouch | null
  mood: Mood | null
  steps: CardStep[]
  path: PathPoint[]
  birthday: { inDays: number; on: string } | null
  conversation: CardConversation | null
  reviews: CardReview[] | null
  money: CardMoney | null
  quote: CardQuote | null
  deals: CardDeal[] | null
  tasks: CardTask[] | null
  meetings: CardMeeting[] | null
  contracts: CardContract[] | null
  loyalty: CardLoyalty | null
  tickets: CardTicket[] | null
  /** What may be done from the card: a button the server would refuse is not drawn. */
  can: { reply: boolean; deals: boolean; quotes: boolean; pay: boolean; tasks: boolean; meetings: boolean; notes: boolean; contracts: boolean }
}

interface ContactRow { id: string; fullName: string; phone: string | null; phones: string[]; dateOfBirth: Date | null; source: string | null; createdAt: Date }

/** The leads this contact was before; only those the reader may open. */
export async function linkedLeadIds(viewer: CardViewer, contactId: string): Promise<string[]> {
  if (!viewer.can("leads")) return []
  const where = await applyRecordFilter(viewer.orgId, viewer.userId, viewer.role, "lead", { organizationId: viewer.orgId, contactId })
  const rows = (await prisma.lead.findMany({ where, select: { id: true }, orderBy: { createdAt: "asc" }, take: 20 })) as Array<{ id: string }>
  return rows.map((row) => row.id)
}

export async function visibleTasks(viewer: CardViewer): Promise<Record<string, unknown> | null> {
  if (!viewer.can("tasks")) return null
  const access = await buildTaskListWhere(viewer.orgId, viewer.userId, viewer.role, parseTaskListFilters(new URLSearchParams()))
  return access.blocked ? null : access.where
}

/** Rows of this person: the contact's own, and those written while he was a lead. */
const whoIs = (contactId: string | null, leadIds: string[]) => ({ OR: [...(contactId ? [{ contactId }] : []), ...(leadIds.length ? [{ leadId: { in: leadIds } }] : [])] })

export async function readConversation(viewer: CardViewer, contactId: string | null, leadIds: string[], now: Date): Promise<{ conversation: CardConversation | null; spokeAt: Date | null; touches: CardTouch[] }> {
  const none = { conversation: null, spokeAt: null, touches: [] }
  if (!viewer.can("inbox")) return none
  const visible = visibleChannelWhere(await hiddenChannelIdsFor(viewer.auth))
  const person = whoIs(contactId, leadIds)
  // The thread is known by its messages too: not every channel ties the conversation itself to the contact.
  const newest = (await prisma.channelMessage.findFirst({
    where: { organizationId: viewer.orgId, conversationId: { not: null }, AND: [person, ...(visible ? [visible] : [])] },
    orderBy: { createdAt: "desc" },
    select: { conversationId: true },
  })) as { conversationId: string } | null
  const row = (await prisma.socialConversation.findFirst({
    where: {
      organizationId: viewer.orgId, deletedAt: null,
      OR: [...(contactId ? [{ contactId }] : []), { id: newest?.conversationId ?? "" }],
      ...(visible ? { AND: [visible] } : {}),
    },
    orderBy: { lastMessageAt: "desc" },
    select: { id: true, platform: true, externalId: true, status: true, metadata: true },
  })) as { id: string; platform: string; externalId: string; status: string; metadata: unknown } | null
  if (!row) return none
  const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {}
  const channel = row.platform === "inbox" && typeof meta.channel === "string" ? meta.channel : row.platform
  const messages = ((await prisma.channelMessage.findMany({
    where: { organizationId: viewer.orgId, conversationId: row.id },
    orderBy: { createdAt: "desc" },
    take: MESSAGES_READ,
    select: { id: true, direction: true, body: true, status: true, messageType: true, metadata: true, createdAt: true, historyImportedAt: true },
  })) as AlertMessage[]).reverse()
  const episode = row.status === "open" ? waitingEpisode(messages, { aiCounts: true, since: null }) : null
  const fresh = episode && now.getTime() - episode.since.getTime() <= EPISODE_MAX_AGE_MS ? episode : null
  const shown = messages.filter((message) => message.direction === "inbound" || outboundKind(message) !== null)
  const author = (message: AlertMessage): string | null => {
    const m = message.metadata && typeof message.metadata === "object" ? (message.metadata as Record<string, unknown>) : {}
    return typeof m.authorName === "string" ? m.authorName : null
  }
  const lastPerson = [...shown].reverse().find((message) => outboundKind(message) === "person")
  const lastAny = shown.at(-1)
  return {
    conversation: {
      id: row.id,
      channel,
      to: row.externalId,
      answerable: ANSWERED_HERE.has(row.platform),
      waitingSince: fresh ? fresh.since.toISOString() : null,
      messages: shown.slice(-MESSAGES_SHOWN).map((message) => ({
        id: message.id, inbound: message.direction === "inbound", auto: message.direction !== "inbound" && outboundKind(message) !== "person",
        body: oneLine(message.body), author: author(message), at: message.createdAt.toISOString(),
      })),
    },
    spokeAt: lastPerson?.createdAt ?? null,
    touches: lastAny ? [{ kind: "message", at: lastAny.createdAt.toISOString(), by: lastAny.direction === "inbound" ? null : author(lastAny), channel, inbound: lastAny.direction === "inbound" }] : [],
  }
}

async function readReviews(viewer: CardViewer, contactId: string): Promise<CardReview[] | null> {
  if (!viewer.can("campaigns")) return null
  const rows = (await prisma.surveyResponse.findMany({
    where: { organizationId: viewer.orgId, contactId, score: { not: null } },
    orderBy: { completedAt: "desc" },
    take: 6,
    select: { id: true, surveyId: true, score: true, comment: true, completedAt: true, survey: { select: { name: true, type: true } } },
  })) as Array<{ id: string; surveyId: string; score: number; comment: string | null; completedAt: Date; survey: { name: string; type: string } }>
  return rows.map((row) => ({
    id: row.id, surveyId: row.surveyId, surveyName: row.survey.name, type: row.survey.type, score: row.score, max: scoreRange(row.survey.type).max,
    comment: oneLine(row.comment) || null, at: row.completedAt.toISOString(),
  }))
}

async function readMoney(viewer: CardViewer, contactId: string, today: Date): Promise<CardMoney | null> {
  if (!viewer.can("invoices")) return null
  const rows = (await prisma.invoice.findMany({
    where: { organizationId: viewer.orgId, OR: [{ contactId }, { contactId: null, deal: { contactId } }] },
    orderBy: { issueDate: "desc" },
    take: 100,
    select: { id: true, invoiceNumber: true, status: true, totalAmount: true, paidAmount: true, balanceDue: true, currency: true, dueDate: true },
  })) as Array<{ id: string; invoiceNumber: string; status: string; totalAmount: unknown; paidAmount: unknown; balanceDue: unknown; currency: string; dueDate: Date | null }>
  const invoices = billedInvoices(rows.map((row) => ({
    id: row.id, invoiceNumber: row.invoiceNumber, status: row.status, currency: row.currency, dueDate: iso(row.dueDate),
    totalAmount: decimalToNumber(row.totalAmount as never), paidAmount: decimalToNumber(row.paidAmount as never), balanceDue: decimalToNumber(row.balanceDue as never),
  })))
  if (invoices.length === 0) return null
  const cents = (value: number) => Math.round(value * 100)
  const sums = new Map<string, { total: number; paid: number; due: number }>()
  for (const invoice of invoices) {
    const sum = sums.get(invoice.currency) ?? { total: 0, paid: 0, due: 0 }
    sum.total += cents(invoice.totalAmount); sum.paid += cents(invoice.paidAmount); sum.due += Math.max(0, cents(invoice.balanceDue))
    sums.set(invoice.currency, sum)
  }
  // Amounts in different currencies are never added: the one with a debt speaks first, the others are named beside it.
  const order = [...sums.entries()].sort((a, b) => b[1].due - a[1].due || b[1].total - a[1].total)
  const [currency, main] = order[0]
  const card = (invoice: (typeof invoices)[number]): CardInvoice => ({
    id: invoice.id, number: invoice.invoiceNumber, status: invoice.status, total: invoice.totalAmount, paid: invoice.paidAmount, due: Math.max(0, invoice.balanceDue), currency: invoice.currency,
    dueDate: invoice.dueDate, overdueDays: invoice.balanceDue > 0 && invoice.dueDate ? Math.max(0, Math.ceil((today.getTime() - new Date(invoice.dueDate).getTime()) / DAY)) : 0,
  })
  const cards = invoices.map(card).sort((a, b) => b.overdueDays - a.overdueDays || Number(b.due > 0) - Number(a.due > 0))
  return {
    currency, total: main.total / 100, paid: main.paid / 100, due: main.due / 100,
    others: order.slice(1).filter(([, sum]) => sum.due > 0).map(([code, sum]) => ({ currency: code, due: sum.due / 100 })),
    invoices: cards.slice(0, 12),
  }
}

async function readDeals(viewer: CardViewer, contactId: string, locale: Locale, now: Date): Promise<{ deals: CardDeal[]; ever: number; points: PathPoint[] } | null> {
  if (!viewer.can("deals")) return null
  const where = await applyRecordFilter(viewer.orgId, viewer.userId, viewer.role, "deal", { organizationId: viewer.orgId, contactId })
  const rows = (await prisma.deal.findMany({
    where, orderBy: { createdAt: "desc" }, take: 12,
    select: { id: true, name: true, valueAmount: true, currency: true, stage: true, pipelineId: true, stageChangedAt: true, createdAt: true },
  })) as Array<{ id: string; name: string; valueAmount: unknown; currency: string; stage: string; pipelineId: string | null; stageChangedAt: Date | null; createdAt: Date }>
  if (rows.length === 0) return { deals: [], ever: 0, points: [] }
  const [rule, stages] = await Promise.all([
    dealStageRule(viewer.orgId),
    prisma.pipelineStage.findMany({
      where: { organizationId: viewer.orgId, isActive: true, isLost: false },
      orderBy: { sortOrder: "asc" }, select: { name: true, displayName: true, pipelineId: true, isWon: true },
    }) as Promise<Array<{ name: string; displayName: string | null; pipelineId: string | null; isWon: boolean }>>,
  ])
  const deals = rows.map((row): CardDeal => {
    const state = rule.isWon(row.stage) ? "won" : rule.isLost(row.stage) ? "lost" : "open"
    const since = row.stageChangedAt ?? row.createdAt
    return {
      id: row.id, name: row.name, amount: decimalToNumber(row.valueAmount as never), currency: row.currency, stage: row.stage, state,
      stageLabel: shownStage(row.stage, stages.find((stage) => stage.name === row.stage && stage.pipelineId === row.pipelineId)?.displayName, locale),
      days: Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY)),
      stages: stages.filter((stage) => stage.pipelineId === row.pipelineId).map((stage) => ({ name: stage.name, label: shownStage(stage.name, stage.displayName, locale), won: stage.isWon })),
    }
  })
  const points = rows.map((row, index): PathPoint => {
    const deal = deals[index]
    const closed = deal.state !== "open"
    return { code: deal.state === "won" ? "won" : deal.state === "lost" ? "lost" : "deal", at: (closed ? row.stageChangedAt ?? row.createdAt : row.createdAt).toISOString(), tone: deal.state === "lost" ? "bad" : "done", text: row.name, amount: deal.amount, currency: row.currency }
  })
  // Open ones first; a won deal is still worth a line, a lost one is in the history.
  const rank = { open: 0, won: 1, lost: 2 }
  return { deals: [...deals].sort((a, b) => rank[a.state] - rank[b.state]).filter((deal) => deal.state !== "lost").slice(0, 3), ever: rows.length, points }
}

async function readQuote(viewer: CardViewer, contactId: string, today: string): Promise<{ quote: CardQuote | null; points: PathPoint[] }> {
  if (!viewer.can("offers")) return { quote: null, points: [] }
  const rows = (await prisma.quote.findMany({
    where: { organizationId: viewer.orgId, OR: [{ contactId }, { contactId: null, deal: { contactId } }] },
    orderBy: { createdAt: "desc" }, take: 10,
    select: { id: true, quoteNumber: true, version: true, status: true, totalAmount: true, currency: true, sentAt: true, acceptedAt: true, viewCount: true, lastViewedAt: true, validUntil: true, dealId: true },
  })) as Array<{ id: string; quoteNumber: string; version: number; status: string; totalAmount: unknown; currency: string; sentAt: Date | null; acceptedAt: Date | null; viewCount: number; lastViewedAt: Date | null; validUntil: Date | null; dealId: string | null }>
  const state = (row: (typeof rows)[number]): CardQuote["state"] | null => {
    const newer = rows.some((other) => other.quoteNumber === row.quoteNumber && other.version > row.version)
    const known = clientQuoteState({ status: row.status, validUntil: row.validUntil, newerVersionExists: newer, today })
    return known === "superseded" ? null : known === "open" ? "waiting" : known === "unsent" ? "draft" : known
  }
  const live = rows.find((row) => state(row) !== null)
  return {
    quote: live ? {
      id: live.id, number: live.quoteNumber, amount: decimalToNumber(live.totalAmount as never), currency: live.currency, state: state(live)!, sentAt: iso(live.sentAt),
      viewCount: live.viewCount, lastViewedAt: iso(live.lastViewedAt), validUntil: iso(live.validUntil), dealId: live.dealId,
    } : null,
    points: rows.filter((row) => row.sentAt && state(row) !== null).slice(0, 2).map((row): PathPoint => ({ code: row.acceptedAt ? "agreed" : "quote", at: (row.acceptedAt ?? row.sentAt)!.toISOString(), tone: "done", text: row.quoteNumber, amount: decimalToNumber(row.totalAmount as never), currency: row.currency })),
  }
}

export async function readTasks(viewer: CardViewer, contactId: string | null, leadIds: string[], now: Date): Promise<CardTask[] | null> {
  const visible = await visibleTasks(viewer)
  if (!visible) return null
  const about = { OR: [...(contactId ? [{ relatedType: "contact", relatedId: contactId }] : []), ...(leadIds.length ? [{ relatedType: "lead", relatedId: { in: leadIds } }] : [])] }
  const select = { id: true, title: true, dueDate: true, status: true }
  const [open, done] = (await Promise.all([
    prisma.task.findMany({ where: { AND: [visible, about, openTaskWhere()] }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 8, select }),
    // What was ticked today stays on the card struck through, so it can be put back.
    prisma.task.findMany({ where: { AND: [visible, about, { status: { in: [...TASK_DONE_STATUSES] } }, { updatedAt: { gte: new Date(now.getTime() - 12 * 3_600_000) } }] }, orderBy: { updatedAt: "desc" }, take: 3, select }),
  ])) as Array<Array<{ id: string; title: string; dueDate: Date | null; status: string }>>
  return [...open.map((row) => ({ ...row, done: false })), ...done.map((row) => ({ ...row, done: true }))].map((row) => ({
    id: row.id, title: row.title, due: iso(row.dueDate), done: row.done, late: !row.done && row.dueDate !== null && row.dueDate < now,
  }))
}

export async function readMeetings(viewer: CardViewer, contactId: string | null, leadIds: string[], now: Date): Promise<{ meetings: CardMeeting[]; held: CardMeeting | null; first: Date | null } | null> {
  if (!viewer.can("bookings")) return null
  const access = await bookingAccessOf({ orgId: viewer.orgId, userId: viewer.userId, role: viewer.role })
  const base = { AND: [bookingScope(access), whoIs(contactId, leadIds)] }
  const select = { id: true, startsAt: true, status: true, bookingPage: { select: { title: true } }, hostUser: { select: { name: true } } }
  type Row = { id: string; startsAt: Date; status: string; bookingPage: { title: string }; hostUser: { name: string | null } }
  const [ahead, past, first] = (await Promise.all([
    prisma.booking.findMany({ where: { ...base, status: "confirmed", startsAt: { gte: now } }, orderBy: { startsAt: "asc" }, take: 3, select }),
    prisma.booking.findMany({ where: { ...base, status: { in: ["confirmed", "completed"] }, startsAt: { lt: now } }, orderBy: { startsAt: "desc" }, take: 1, select }),
    prisma.booking.findFirst({ where: { ...base, status: { in: ["confirmed", "completed"] }, startsAt: { lt: now } }, orderBy: { startsAt: "asc" }, select: { startsAt: true } }),
  ])) as [Row[], Row[], { startsAt: Date } | null]
  const card = (row: Row, upcoming: boolean): CardMeeting => ({ id: row.id, title: row.bookingPage.title, host: row.hostUser.name, startsAt: row.startsAt.toISOString(), upcoming })
  return { meetings: ahead.map((row) => card(row, true)), held: past[0] ? card(past[0], false) : null, first: first?.startsAt ?? null }
}

async function readContracts(viewer: CardViewer, contactId: string, today: Date): Promise<CardContract[] | null> {
  if (!viewer.can("contracts")) return null
  const rows = (await prisma.contract.findMany({
    where: { organizationId: viewer.orgId, contactId, status: { notIn: ["cancelled", "rejected", "terminated", "renewed", "expired"] } },
    orderBy: { createdAt: "desc" }, take: 3,
    select: { id: true, contractNumber: true, title: true, status: true, startDate: true, endDate: true },
  })) as Array<{ id: string; contractNumber: string; title: string; status: string; startDate: Date | null; endDate: Date | null }>
  return rows.map((row) => {
    const span = row.startDate && row.endDate ? row.endDate.getTime() - row.startDate.getTime() : 0
    return {
      id: row.id, number: row.contractNumber, title: row.title, status: row.status, startDate: iso(row.startDate), endDate: iso(row.endDate),
      daysLeft: row.endDate ? Math.round((row.endDate.getTime() - today.getTime()) / DAY) : null,
      passed: span > 0 ? Math.min(100, Math.max(0, Math.round(((today.getTime() - row.startDate!.getTime()) / span) * 100))) : null,
    }
  })
}

async function readLoyalty(viewer: CardViewer, contactId: string, locale: Locale): Promise<CardLoyalty | null> {
  if (!viewer.can("loyalty")) return null
  const account = (await prisma.loyaltyAccount.findFirst({ where: { organizationId: viewer.orgId, contactId }, select: { id: true, points: true, tier: true } })) as { id: string; points: number; tier: string | null } | null
  if (!account) return null
  const [tier, reward] = (await Promise.all([
    account.tier ? prisma.loyaltyTier.findFirst({ where: { organizationId: viewer.orgId, code: account.tier }, select: { code: true, name: true, description: true, minLifetimePoints: true } }) : null,
    prisma.loyaltyReward.findFirst({ where: { organizationId: viewer.orgId, isActive: true, pointsCost: { gt: account.points } }, orderBy: { pointsCost: "asc" }, select: { name: true, pointsCost: true } }),
  ])) as [Parameters<typeof shownTier>[0] | null, { name: string; pointsCost: number } | null]
  return {
    accountId: account.id, points: account.points, tier: tier ? shownTier(tier, seedLanguage(locale)).name : null,
    next: reward ? { name: reward.name, cost: reward.pointsCost, missing: reward.pointsCost - account.points } : null,
  }
}

export async function readTickets(viewer: CardViewer, contactId: string | null, leadIds: string[], now: Date): Promise<CardTicket[] | null> {
  if (!viewer.can("tickets")) return null
  const where = await applyRecordFilter(viewer.orgId, viewer.userId, viewer.role, "ticket", {
    organizationId: viewer.orgId, AND: [whoIs(contactId, leadIds), openTicketWhere()],
  })
  const rows = (await prisma.ticket.findMany({ where, orderBy: { createdAt: "desc" }, take: 3, select: { id: true, ticketNumber: true, subject: true, status: true, slaDueAt: true, createdAt: true } })) as Array<{ id: string; ticketNumber: string; subject: string; status: string; slaDueAt: Date | null; createdAt: Date }>
  return rows.map((row) => ({ id: row.id, number: row.ticketNumber, subject: oneLine(row.subject, 160), status: row.status, late: row.slaDueAt !== null && row.slaDueAt < now, at: row.createdAt.toISOString() }))
}

/** Calls, notes of a talk, letters and visits — for «the last contact» and for whether anybody spoke to him at all. */
export async function readTouches(viewer: CardViewer, contactId: string | null, leadIds: string[], now: Date): Promise<{ touches: CardTouch[]; spokeAt: Date | null; points: PathPoint[] }> {
  const person = whoIs(contactId, leadIds)
  const about = { OR: [...(contactId ? [{ contactId }] : []), ...(leadIds.length ? [{ relatedType: "lead", relatedId: { in: leadIds } }] : [])] }
  const [call, noted, letter, visits] = (await Promise.all([
    prisma.callLog.findMany({ where: { organizationId: viewer.orgId, ...person }, orderBy: { createdAt: "desc" }, take: 10, select: { startedAt: true, createdAt: true, duration: true, wasAnswered: true, status: true, direction: true, userId: true } }),
    prisma.activity.findFirst({ where: { organizationId: viewer.orgId, AND: [about, { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] }], type: { in: ["call", "meeting"] } }, orderBy: { createdAt: "desc" }, select: { type: true, createdAt: true, createdBy: true } }),
    prisma.emailLog.findFirst({ where: { organizationId: viewer.orgId, ...person, campaignId: null, status: { notIn: ["failed", "bounced", "pending"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true, sentBy: true, direction: true } }),
    viewer.can("events") ? prisma.eventParticipant.findMany({ where: { event: { organizationId: viewer.orgId, startDate: { lte: now } }, status: "attended", AND: [person] }, orderBy: { event: { startDate: "asc" } }, take: 10, select: { event: { select: { name: true, startDate: true } } } }) : [],
  ])) as [
    Array<{ startedAt: Date | null; createdAt: Date; duration: number | null; wasAnswered: boolean; status: string; direction: string; userId: string | null }>,
    { type: string; createdAt: Date; createdBy: string | null } | null,
    { createdAt: Date; sentBy: string | null; direction: string } | null,
    Array<{ event: { name: string; startDate: Date } }>,
  ]
  const talked = call.find((row) => row.wasAnswered || (row.status === "completed" && (row.duration ?? 0) > 0))
  const ids = [...new Set([talked?.userId, noted?.createdBy, letter?.sentBy].filter((id): id is string => typeof id === "string"))]
  const people = new Map(((ids.length ? await prisma.user.findMany({ where: { organizationId: viewer.orgId, id: { in: ids } }, select: { id: true, name: true } }) : []) as Array<{ id: string; name: string | null }>).map((row) => [row.id, row.name]))
  const by = (id: string | null | undefined): string | null => (id ? people.get(id) ?? null : null)
  const touches: CardTouch[] = []
  if (talked) touches.push({ kind: "call", at: (talked.startedAt ?? talked.createdAt).toISOString(), by: by(talked.userId), inbound: talked.direction === "inbound" })
  if (noted) touches.push({ kind: noted.type === "meeting" ? "meeting" : "call", at: noted.createdAt.toISOString(), by: by(noted.createdBy) })
  if (letter) touches.push({ kind: "email", at: letter.createdAt.toISOString(), by: by(letter.sentBy), inbound: letter.direction === "inbound" })
  for (const visit of visits) touches.push({ kind: "event", at: visit.event.startDate.toISOString(), by: null })
  const spoken = [talked ? talked.startedAt ?? talked.createdAt : null, noted?.createdAt ?? null].filter((value): value is Date => value !== null)
  return {
    touches,
    spokeAt: spoken.length ? new Date(Math.max(...spoken.map((value) => value.getTime()))) : null,
    points: visits.map((visit): PathPoint => ({ code: "event", at: visit.event.startDate.toISOString(), tone: "done", text: visit.event.name })),
  }
}

export async function readContactCard(viewer: CardViewer, contactId: string, options: { locale: Locale; now?: Date }): Promise<PersonCard | null> {
  const now = options.now ?? new Date()
  const { orgId } = viewer
  const where = await applyRecordFilter(orgId, viewer.userId, viewer.role, "contact", { id: contactId, organizationId: orgId })
  const [contact, organization, leadIds] = (await Promise.all([
    prisma.contact.findFirst({ where, select: { id: true, fullName: true, phone: true, phones: true, dateOfBirth: true, source: true, createdAt: true } }),
    prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } }),
    linkedLeadIds(viewer, contactId),
  ])) as [ContactRow | null, { settings: unknown } | null, string[]]
  if (!contact) return null
  const settings = organization?.settings
  const today = dayIn(now, reportingZone(null, organizationTimezone(settings)))
  const { today: billingDay } = organizationToday(settings, now)

  const [talk, reviews, money, deals, quotes, tasks, meetings, contracts, loyalty, tickets, touched, firstLead] = await Promise.all([
    readConversation(viewer, contactId, leadIds, now),
    readReviews(viewer, contactId),
    readMoney(viewer, contactId, billingDay),
    readDeals(viewer, contactId, options.locale, now),
    readQuote(viewer, contactId, today),
    readTasks(viewer, contactId, leadIds, now),
    readMeetings(viewer, contactId, leadIds, now),
    readContracts(viewer, contactId, billingDay),
    readLoyalty(viewer, contactId, options.locale),
    readTickets(viewer, contactId, leadIds, now),
    readTouches(viewer, contactId, leadIds, now),
    leadIds.length ? (prisma.lead.findFirst({ where: { organizationId: orgId, id: { in: leadIds } }, orderBy: { createdAt: "asc" }, select: { createdAt: true, source: true } }) as Promise<{ createdAt: Date; source: string | null } | null>) : null,
  ])

  const touches: CardTouch[] = [...talk.touches, ...touched.touches]
  if (reviews?.[0]) touches.push({ kind: "review", at: reviews[0].at, by: null, inbound: true })
  if (meetings?.held) touches.push({ kind: "meeting", at: meetings.held.startsAt, by: meetings.held.host })
  const latest = lastTouch(touches, now)
  const spoken = [talk.spokeAt, touched.spokeAt, meetings?.held ? new Date(meetings.held.startsAt) : null].filter((value): value is Date => value !== null)
  const spokeAt = spoken.length ? new Date(Math.max(...spoken.map((value) => value.getTime()))).toISOString() : null
  const birthday = readBirthday(contact.dateOfBirth)
  const next = birthday ? nextBirthday(birthday, today) : null

  const can: PersonCard["can"] = {
    reply: viewer.can("inbox", "write"), deals: viewer.can("deals", "write"), quotes: viewer.can("offers", "write"), pay: viewer.can("invoices", "write"),
    tasks: viewer.can("tasks", "write"), meetings: viewer.can("bookings", "write"), notes: viewer.can("contacts", "write"), contracts: viewer.can("contracts", "write"),
  }
  const facts = {
    now, reviews: reviews ?? [], conversation: talk.conversation, money, quote: quotes.quote, tickets: tickets ?? [], tasks: tasks ?? [],
    birthdayIn: next?.inDays ?? null, touched: touches.length > 0, spokeAt, hasPhone: Boolean(contact.phone || contact.phones.some((phone) => phone.trim())),
    createdAt: contact.createdAt.toISOString(), dealsEver: deals ? deals.ever : null,
  }
  const came = firstLead && firstLead.createdAt < contact.createdAt ? firstLead : null
  const path: PathPoint[] = [
    { code: came ? "lead" : "came", at: (came?.createdAt ?? contact.createdAt).toISOString(), tone: "done", text: came?.source ?? contact.source ?? undefined },
    ...touched.points, ...(deals?.points ?? []), ...quotes.points,
    ...(meetings?.first ? [{ code: "met" as const, at: meetings.first.toISOString(), tone: "done" as const }] : []),
    ...(reviews ?? []).slice(0, 3).map((review): PathPoint => ({ code: "review", at: review.at, tone: review.score <= (review.type === "nps" ? 6 : review.max * 0.45) ? "bad" : "done", score: review.score })),
    ...(touched.spokeAt ? [{ code: "spoke" as const, at: touched.spokeAt.toISOString(), tone: "done" as const }] : []),
  ]
  return {
    contact: { id: contact.id, name: contact.fullName, createdAt: contact.createdAt.toISOString() },
    lastTouch: latest,
    mood: cardMood({ ...facts, lastTouchAt: latest?.at ?? null, meetingAhead: (meetings?.meetings.length ?? 0) > 0 }),
    steps: cardSteps({ ...facts, can: { reply: can.reply, pay: can.pay, deal: can.deals } }),
    path: cardPath(path),
    birthday: next && next.inDays <= NEW_PERSON_DAYS ? next : null,
    conversation: talk.conversation, reviews, money, quote: quotes.quote, deals: deals?.deals ?? null, tasks,
    meetings: meetings?.meetings ?? null, contracts, loyalty, tickets, can,
  }
}
