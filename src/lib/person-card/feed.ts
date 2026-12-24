/**
 * One history of a person: what was written, said, sold, paid, met and answered, in one list (owner 2026-12-24, mock-up
 * docs/mockups/contact-lead-cards). The contact's card had two — it opened on the incomplete one, hand-written records only,
 * and the full one knew nothing of deals, quotes, invoices, payments, meetings, events and survey answers. A contact who
 * was a lead first began from nothing: the lead's calls, messages and tasks stayed with the lead.
 *
 * Nothing is stored for it: every source is read by its own rule (viewer.ts), newest first, and merged. The answer carries
 * no words of the interface — a kind and its values; the screen says them in the reader's language.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { mayHearStaffCall, STAFF_CALL_MARK } from "@/lib/calls/access"
import { hiddenChannelIdsFor, visibleChannelWhere } from "@/lib/inbox/channel-access"
import { bookingAccessOf, bookingScope } from "@/lib/booking/access"
import { dealChange } from "@/lib/deals/deal-change"
import { shownStage } from "@/lib/ai/stage-labels"
import { scoreRange } from "@/lib/surveys/survey-texts"
import type { Locale } from "@/i18n/routing"
import { linkedLeadIds, visibleTasks } from "./read"
import type { CardViewer } from "./viewer"

export const FEED_GROUPS = ["talk", "sale", "money", "meet", "review", "note"] as const
export type FeedGroup = (typeof FEED_GROUPS)[number]
export type FeedKind =
  | "call" | "message" | "email" | "note" | "task" | "ticket" | "deal" | "quote" | "contract" | "invoice" | "payment"
  | "meeting" | "event" | "review" | "form" | "converted" | "points"

export interface FeedItem {
  id: string
  kind: FeedKind
  group: FeedGroup
  at: string
  /** Written while the person was a lead. */
  lead: boolean
  tone: "plain" | "good" | "bad" | "warn"
  title: string | null
  text: string | null
  href: string | null
  by: string | null
  meta: Record<string, string | number | boolean | null>
}

const GROUP: Record<FeedKind, FeedGroup> = {
  call: "talk", message: "talk", email: "talk", note: "note", task: "note", ticket: "talk", deal: "sale", quote: "sale", contract: "sale",
  converted: "sale", invoice: "money", payment: "money", points: "money", meeting: "meet", event: "meet", review: "review", form: "note",
}

export const FEED_PAGE = 30
const TAKE = FEED_PAGE + 1

const line = (text: string | null | undefined, max = 280): string | null => {
  const squeezed = (text ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
  if (!squeezed) return null
  return squeezed.length > max ? `${squeezed.slice(0, max)}…` : squeezed
}
const num = (value: unknown): number => decimalToNumber(value as never)

interface Source { items: FeedItem[]; full: boolean }
const EMPTY: Source = { items: [], full: false }

/** Rows of one source as items; `full` — the source gave all it was asked for, so older ones may be missing. */
function source<T>(rows: readonly T[], item: (row: T) => Omit<FeedItem, "group"> & { user?: string | null }): Source & { users: Map<string, string> } {
  const users = new Map<string, string>()
  const items = rows.map((row): FeedItem => {
    const { user, ...made } = item(row)
    if (user) users.set(made.id, user)
    return { ...made, group: GROUP[made.kind] }
  })
  return { items, full: rows.length >= TAKE, users }
}

export interface FeedOptions { group?: FeedGroup | null; before?: Date | null; locale: Locale; /** The organisation's day a moment falls on. */ day: (iso: string) => string }
export interface FeedPage { items: FeedItem[]; next: string | null; groups: FeedGroup[] }

/**
 * Merges the sources into one page. A source that gave its whole share may hold more rows older than its last one, so
 * nothing older than the newest such border is shown yet: a page never skips a row it would have to show later.
 */
export function mergePage(sources: readonly Source[], group: FeedGroup | null): Pick<FeedPage, "items" | "next"> {
  const border = sources.filter((one) => one.full && one.items.length > 0).map((one) => one.items[one.items.length - 1].at).sort().at(-1) ?? null
  const all = sources.flatMap((one) => one.items).filter((item) => !group || item.group === group).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1))
  const ready = border ? all.filter((item) => item.at >= border) : all
  // The next page asks for what is older than this one's last row, so rows of that very moment stay together.
  const last = ready[FEED_PAGE - 1]?.at
  const page = last ? ready.filter((item, index) => index < FEED_PAGE || item.at === last) : ready
  const more = ready.length > page.length || border !== null
  return { items: page, next: more ? page.at(-1)?.at ?? border : null }
}

/** Messages of one conversation on one day are one line: a chat of thirty lines must not hide the payment before it. */
export function foldMessages(items: readonly FeedItem[], day: (iso: string) => string): FeedItem[] {
  const folded: FeedItem[] = []
  const seen = new Map<string, FeedItem>()
  for (const item of items) {
    const talk = item.kind === "message" ? item.meta.conversationId : null
    const key = talk ? `${talk}:${day(item.at)}` : null
    const first = key ? seen.get(key) : undefined
    if (first) { first.meta = { ...first.meta, count: Number(first.meta.count ?? 1) + 1 }; continue }
    const own = { ...item, meta: { ...item.meta } }
    if (key) seen.set(key, own)
    folded.push(own)
  }
  return folded
}

/** How long after a call its result is still written down about that call. */
const TALK_WRITTEN_WITHIN_MS = 2 * 3_600_000

/**
 * A call made from the CRM leaves its own row, and what was agreed is written down after it — one talk, not two rows.
 * The call takes the words; a talk written with no call before it stays as it is.
 */
export function foldTalks(items: readonly FeedItem[]): FeedItem[] {
  const taken = new Map<string, FeedItem>()
  const said = new Set<string>()
  for (const note of items) {
    if (note.kind !== "note" || note.meta.type !== "call") continue
    const written = Date.parse(note.at)
    const call = items.find((item) => item.kind === "call" && !taken.has(item.id) && item.by === note.by && written >= Date.parse(item.at) && written - Date.parse(item.at) <= TALK_WRITTEN_WITHIN_MS)
    if (!call) continue
    taken.set(call.id, note)
    said.add(note.id)
  }
  return items.filter((item) => !said.has(item.id)).map((item) => {
    const note = taken.get(item.id)
    return note ? { ...item, title: note.title, text: note.text ?? item.text, tone: "good", meta: { ...item.meta, answered: true } } : item
  })
}

/** The deals the changes were made to, as this person may see them: the name, and a stage said as the board says it. */
async function changedDeals(viewer: CardViewer, ids: string[], locale: Locale): Promise<Map<string, { name: string; currency: string | null; stage: (name: string) => string }>> {
  if (ids.length === 0 || !viewer.can("deals")) return new Map()
  const { orgId } = viewer
  const where = await applyRecordFilter(orgId, viewer.userId, viewer.role, "deal", { organizationId: orgId, id: { in: [...new Set(ids)] } })
  const deals = (await prisma.deal.findMany({ where, select: { id: true, name: true, currency: true, pipelineId: true } })) as Array<{ id: string; name: string; currency: string | null; pipelineId: string | null }>
  const stages = (await prisma.pipelineStage.findMany({ where: { organizationId: orgId, pipelineId: { in: deals.flatMap((deal) => deal.pipelineId ?? []) } }, select: { name: true, displayName: true, pipelineId: true } })) as Array<{ name: string; displayName: string | null; pipelineId: string | null }>
  return new Map(deals.map((deal) => [deal.id, { name: deal.name, currency: deal.currency, stage: (name: string) => shownStage(name, stages.find((one) => one.name === name && one.pipelineId === deal.pipelineId)?.displayName, locale) }]))
}

export async function readContactFeed(viewer: CardViewer, contactId: string, options: FeedOptions): Promise<FeedPage | null> {
  const { orgId } = viewer
  const visibleContact = await applyRecordFilter(orgId, viewer.userId, viewer.role, "contact", { id: contactId, organizationId: orgId })
  const contact = (await prisma.contact.findFirst({ where: visibleContact, select: { id: true } })) as { id: string } | null
  if (!contact) return null
  const leadIds = await linkedLeadIds(viewer, contactId)
  return readFeed(viewer, { contactId, leadIds }, options)
}

export async function readLeadFeed(viewer: CardViewer, leadId: string, options: FeedOptions): Promise<FeedPage | null> {
  const where = await applyRecordFilter(viewer.orgId, viewer.userId, viewer.role, "lead", { id: leadId, organizationId: viewer.orgId })
  const lead = (await prisma.lead.findFirst({ where, select: { id: true } })) as { id: string } | null
  return lead ? readFeed(viewer, { contactId: null, leadIds: [lead.id] }, options) : null
}

/** The same history for a person known only as a lead: `contactId` is null, and every row is the lead's own. */
export async function readFeed(viewer: CardViewer, person: { contactId: string | null; leadIds: string[] }, options: FeedOptions): Promise<FeedPage> {
  const { orgId } = viewer
  const { contactId, leadIds } = person
  const group = options.group ?? null
  const older = options.before ? { lt: options.before } : undefined
  const want = (kind: FeedKind) => !group || GROUP[kind] === group
  const who = { OR: [...(contactId ? [{ contactId }] : []), ...(leadIds.length ? [{ leadId: { in: leadIds } }] : [])] }
  const related = { OR: [...(contactId ? [{ relatedType: "contact", relatedId: contactId }] : []), ...(leadIds.length ? [{ relatedType: "lead", relatedId: { in: leadIds } }] : [])] }
  const ofContact = <T,>(read: (id: string) => Promise<T>, none: T): Promise<T> => (contactId ? read(contactId) : Promise.resolve(none))
  const isLead = (row: { contactId?: string | null }) => contactId !== null && row.contactId !== contactId
  const hearer = { role: viewer.role, userId: viewer.userId }
  const newest = { createdAt: "desc" as const }

  const hidden = visibleChannelWhere(await hiddenChannelIdsFor(viewer.auth))
  const [tasksWhere, booking] = await Promise.all([want("task") ? visibleTasks(viewer) : null, want("meeting") && viewer.can("bookings") ? bookingAccessOf({ orgId, userId: viewer.userId, role: viewer.role }) : null])

  const sources = await Promise.all([
    want("call") ? prisma.callLog.findMany({
      where: { organizationId: orgId, AND: [who, ...(hidden ? [hidden] : [])], ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE,
      select: { id: true, contactId: true, direction: true, status: true, duration: true, wasAnswered: true, disposition: true, notes: true, transcription: true, insights: true, createdAt: true, userId: true, ...STAFF_CALL_MARK },
    }).then((rows: never[]) => source(rows, (row: any) => {
      // An employee's recorded call: what was said on it is for the team's lead and that employee (lib/calls/access).
      const open = mayHearStaffCall(hearer, row)
      const summary = open && row.insights && typeof row.insights === "object" && typeof row.insights.summary === "string" ? row.insights.summary : null
      const answered = row.wasAnswered || (row.status === "completed" && (row.duration ?? 0) > 0)
      return {
        id: `call:${row.id}`, kind: "call", at: row.createdAt.toISOString(), lead: isLead(row), tone: answered ? "good" : "warn", title: null, by: null, user: row.userId,
        text: line(row.notes) ?? line(summary) ?? (open ? line(row.transcription) : null), href: null,
        meta: { direction: row.direction, answered, minutes: row.duration ? Math.max(1, Math.round(row.duration / 60)) : null, disposition: row.disposition ?? null },
      }
    })) : EMPTY,
    want("message") && viewer.can("inbox") ? prisma.channelMessage.findMany({
      where: { organizationId: orgId, AND: [who, ...(hidden ? [hidden] : [])], ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE,
      select: { id: true, contactId: true, conversationId: true, direction: true, channelType: true, body: true, status: true, createdAt: true },
    }).then((rows: never[]) => source(rows, (row: any) => ({
      id: `message:${row.id}`, kind: "message", at: row.createdAt.toISOString(), lead: isLead(row), tone: row.status === "failed" ? "bad" : "plain", title: null, text: line(row.body), by: null,
      href: row.conversationId ? `/inbox?conversation=${row.conversationId}` : null, meta: { direction: row.direction, channel: row.channelType ?? null, conversationId: row.conversationId ?? null, failed: row.status === "failed" },
    }))) : EMPTY,
    want("email") ? prisma.emailLog.findMany({
      where: { organizationId: orgId, AND: [who], ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE,
      select: { id: true, contactId: true, direction: true, subject: true, body: true, status: true, campaignId: true, openedAt: true, createdAt: true, sentBy: true },
    }).then((rows: never[]) => source(rows, (row: any) => ({
      id: `email:${row.id}`, kind: "email", at: row.createdAt.toISOString(), lead: isLead(row), tone: ["failed", "bounced"].includes(row.status) ? "bad" : "plain", title: line(row.subject, 160), text: line(row.body), href: null, by: null, user: row.sentBy,
      meta: { direction: row.direction, campaign: row.campaignId !== null, opened: row.openedAt !== null, failed: ["failed", "bounced"].includes(row.status) },
    }))) : EMPTY,
    // Hand-written records. A call or a letter the system logged itself is shown by its own row above, not twice.
    want("note") || want("call") || want("deal") ? prisma.activity.findMany({
      where: {
        organizationId: orgId, ...(older ? { createdAt: older } : {}),
        AND: [
          { OR: [...(contactId ? [{ contactId }] : []), related] },
          { OR: [{ type: { notIn: ["call", "email"] } }, { type: { in: ["call", "email"] }, createdBy: { not: null } }] },
        ],
      }, orderBy: newest, take: TAKE,
      select: { id: true, contactId: true, type: true, subject: true, description: true, createdAt: true, createdBy: true, scheduledAt: true, relatedType: true, relatedId: true },
    }).then(async (rows: any[]) => {
      const changes = new Map(rows.flatMap((row) => { const change = row.relatedId ? dealChange(row) : null; return change ? [[row.id, change] as const] : [] }))
      const deals = await changedDeals(viewer, rows.filter((row) => changes.has(row.id)).map((row) => row.relatedId), options.locale)
      const calls = rows.filter((row) => row.type === "call").map((row) => row.id)
      const mirrored = new Set(calls.length ? ((await prisma.callLog.findMany({ where: { organizationId: orgId, activityId: { in: calls } }, select: { activityId: true } })) as Array<{ activityId: string }>).map((row) => row.activityId) : [])
      // A change of a deal this person may not open is not told either.
      const made = source(rows.filter((row) => !mirrored.has(row.id) && (!changes.has(row.id) || deals.has(row.relatedId))), (row: any): Omit<FeedItem, "group"> & { user?: string | null } => {
        const change = changes.get(row.id)
        const deal = change && deals.get(row.relatedId)
        if (change && deal) return {
          id: `activity:${row.id}`, kind: "deal", at: row.createdAt.toISOString(), lead: isLead(row), tone: "plain", title: deal.name, text: null, href: `/deals/${row.relatedId}`, by: null, user: row.createdBy,
          meta: { change: change.change, to: change.change === "stage" && change.to ? deal.stage(change.to) : change.to, currency: deal.currency },
        }
        return {
          id: `activity:${row.id}`, kind: "note", at: row.createdAt.toISOString(), lead: isLead(row), tone: "plain", title: line(row.subject, 200), text: line(row.description, 600), href: null, by: null, user: row.createdBy, meta: { type: row.type, scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null },
        }
      })
      // A talk written down by hand is a talk: it stands with the calls when they are asked for.
      for (const item of made.items) if (["call", "email"].includes(String(item.meta.type))) item.group = "talk"; else if (item.meta.type === "meeting") item.group = "meet"
      return { ...made, full: rows.length >= TAKE }
    }) : EMPTY,
    tasksWhere ? prisma.task.findMany({ where: { AND: [tasksWhere, related, ...(older ? [{ createdAt: older }] : [])] }, orderBy: newest, take: TAKE, select: { id: true, title: true, status: true, dueDate: true, relatedType: true, createdAt: true, assignedTo: true } })
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `task:${row.id}`, kind: "task", at: row.createdAt.toISOString(), lead: contactId !== null && row.relatedType === "lead", tone: "plain", title: line(row.title, 200), text: null, href: `/tasks/${row.id}`, by: null, user: row.assignedTo, meta: { status: row.status } }))) : EMPTY,
    want("ticket") && viewer.can("tickets") ? applyRecordFilter(orgId, viewer.userId, viewer.role, "ticket", { organizationId: orgId, AND: [who], ...(older ? { createdAt: older } : {}) })
      .then((where) => prisma.ticket.findMany({ where, orderBy: newest, take: TAKE, select: { id: true, contactId: true, ticketNumber: true, subject: true, status: true, createdAt: true } }))
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `ticket:${row.id}`, kind: "ticket", at: row.createdAt.toISOString(), lead: isLead(row), tone: "warn", title: line(row.subject, 200), text: null, href: `/tickets/${row.id}`, by: null, meta: { number: row.ticketNumber, status: row.status } }))) : EMPTY,
    want("deal") && viewer.can("deals") ? ofContact(async (id) => prisma.deal.findMany({ where: await applyRecordFilter(orgId, viewer.userId, viewer.role, "deal", { organizationId: orgId, contactId: id, ...(older ? { createdAt: older } : {}) }), orderBy: newest, take: TAKE, select: { id: true, name: true, valueAmount: true, currency: true, createdAt: true, assignedTo: true } }), [])
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `deal:${row.id}`, kind: "deal", at: row.createdAt.toISOString(), lead: false, tone: "plain", title: line(row.name, 200), text: null, href: `/deals/${row.id}`, by: null, user: row.assignedTo, meta: { amount: num(row.valueAmount), currency: row.currency } }))) : EMPTY,
    want("quote") && viewer.can("offers") ? ofContact((id) => prisma.quoteEvent.findMany({
      where: { organizationId: orgId, kind: { in: ["sent", "viewed", "accepted", "rejected", "question"] }, quote: { OR: [{ contactId: id }, { contactId: null, deal: { contactId: id } }] }, ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE,
      select: { id: true, kind: true, createdAt: true, userId: true, body: true, quote: { select: { id: true, quoteNumber: true, totalAmount: true, currency: true } } },
    }), []).then((rows: never[]) => source(rows, (row: any) => ({
      id: `quote:${row.id}`, kind: "quote", at: row.createdAt.toISOString(), lead: false, tone: row.kind === "accepted" ? "good" : row.kind === "rejected" ? "bad" : row.kind === "question" ? "warn" : "plain", title: row.quote.quoteNumber,
      // A reason of refusal is kept sealed; the customer's question is his own words.
      text: row.kind === "question" ? line(row.body) : null, href: `/quotes/${row.quote.id}`, by: null, user: row.userId, meta: { step: row.kind, amount: num(row.quote.totalAmount), currency: row.quote.currency },
    }))) : EMPTY,
    want("contract") && viewer.can("contracts") ? ofContact((id) => prisma.contract.findMany({ where: { organizationId: orgId, contactId: id, ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE, select: { id: true, contractNumber: true, title: true, status: true, createdAt: true, createdBy: true } }), [])
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `contract:${row.id}`, kind: "contract", at: row.createdAt.toISOString(), lead: false, tone: "plain", title: line(row.title, 200), text: null, href: `/contracts/${row.id}`, by: null, user: row.createdBy, meta: { number: row.contractNumber, status: row.status } }))) : EMPTY,
    want("invoice") && viewer.can("invoices") ? ofContact((id) => prisma.invoice.findMany({ where: { organizationId: orgId, status: { notIn: ["draft", "cancelled"] }, OR: [{ contactId: id }, { contactId: null, deal: { contactId: id } }], ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE, select: { id: true, invoiceNumber: true, totalAmount: true, currency: true, createdAt: true, createdBy: true } }), [])
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `invoice:${row.id}`, kind: "invoice", at: row.createdAt.toISOString(), lead: false, tone: "plain", title: row.invoiceNumber, text: null, href: `/invoices/${row.id}`, by: null, user: row.createdBy, meta: { amount: num(row.totalAmount), currency: row.currency } }))) : EMPTY,
    want("payment") && viewer.can("invoices") ? ofContact((id) => prisma.invoicePayment.findMany({ where: { organizationId: orgId, invoice: { OR: [{ contactId: id }, { contactId: null, deal: { contactId: id } }] }, ...(older ? { paymentDate: older } : {}) }, orderBy: { paymentDate: "desc" }, take: TAKE, select: { id: true, amount: true, currency: true, paymentDate: true, createdBy: true, invoice: { select: { id: true, invoiceNumber: true } } } }), [])
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `payment:${row.id}`, kind: "payment", at: row.paymentDate.toISOString(), lead: false, tone: "good", title: row.invoice.invoiceNumber, text: null, href: `/invoices/${row.invoice.id}`, by: null, user: row.createdBy, meta: { amount: num(row.amount), currency: row.currency } }))) : EMPTY,
    booking ? prisma.booking.findMany({ where: { AND: [bookingScope(booking), who], startsAt: { lte: new Date(), ...older } }, orderBy: { startsAt: "desc" }, take: TAKE, select: { id: true, contactId: true, status: true, startsAt: true, outcomeNote: true, bookingPage: { select: { title: true } }, hostUser: { select: { name: true } } } })
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `meeting:${row.id}`, kind: "meeting", at: row.startsAt.toISOString(), lead: isLead(row), tone: row.status === "no_show" ? "bad" : row.status === "cancelled" ? "warn" : "good", title: row.bookingPage.title, text: line(row.outcomeNote), href: null, by: row.hostUser.name, meta: { status: row.status } }))) : EMPTY,
    want("event") && viewer.can("events") ? prisma.eventParticipant.findMany({ where: { AND: [who], status: { not: "invited" }, event: { organizationId: orgId, ...(older ? { startDate: older } : {}) } }, orderBy: { event: { startDate: "desc" } }, take: TAKE, select: { id: true, contactId: true, status: true, event: { select: { id: true, name: true, startDate: true } } } })
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `event:${row.id}`, kind: "event", at: row.event.startDate.toISOString(), lead: isLead(row), tone: row.status === "attended" ? "good" : row.status === "no_show" ? "bad" : "plain", title: line(row.event.name, 200), text: null, href: `/events/${row.event.id}`, by: null, meta: { status: row.status } }))) : EMPTY,
    want("review") && viewer.can("campaigns") ? ofContact((id) => prisma.surveyResponse.findMany({ where: { organizationId: orgId, contactId: id, ...(older ? { completedAt: older } : {}) }, orderBy: { completedAt: "desc" }, take: TAKE, select: { id: true, surveyId: true, score: true, comment: true, completedAt: true, survey: { select: { name: true, type: true } } } }), [])
      .then((rows: never[]) => source(rows, (row: any) => {
        const max = scoreRange(row.survey.type).max
        const share = row.score === null ? null : row.score / max
        return { id: `review:${row.id}`, kind: "review", at: row.completedAt.toISOString(), lead: false, tone: share === null ? "plain" : share <= (row.survey.type === "nps" ? 0.6 : 0.45) ? "bad" : share >= 0.8 ? "good" : "plain", title: line(row.survey.name, 200), text: line(row.comment), href: `/surveys/${row.surveyId}`, by: null, meta: { score: row.score, max } }
      })) : EMPTY,
    want("form") && leadIds.length ? prisma.formSubmission.findMany({ where: { organizationId: orgId, leadId: { in: leadIds }, ...(older ? { createdAt: older } : {}) }, orderBy: newest, take: TAKE, select: { id: true, source: true, createdAt: true } })
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `form:${row.id}`, kind: "form", at: row.createdAt.toISOString(), lead: contactId !== null, tone: "plain", title: line(row.source, 160), text: null, href: null, by: null, meta: {} }))) : EMPTY,
    want("converted") && contactId && leadIds.length ? prisma.lead.findMany({ where: { organizationId: orgId, id: { in: leadIds }, convertedAt: older ?? { not: null } }, orderBy: { convertedAt: "desc" }, take: TAKE, select: { id: true, convertedAt: true, contactName: true } })
      .then((rows: never[]) => source(rows, (row: any) => ({ id: `converted:${row.id}`, kind: "converted", at: row.convertedAt.toISOString(), lead: false, tone: "good", title: row.contactName, text: null, href: `/leads/${row.id}`, by: null, meta: {} }))) : EMPTY,
  ]) as Array<Source & { users?: Map<string, string> }>

  const { items, next } = mergePage(sources, group)
  const users = new Map<string, string>()
  for (const one of sources) for (const [id, user] of one.users ?? []) users.set(id, user)
  const ids = [...new Set(items.map((item) => users.get(item.id)).filter((id): id is string => typeof id === "string"))]
  const names = new Map(((ids.length ? await prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } }) : []) as Array<{ id: string; name: string | null }>).map((row) => [row.id, row.name]))
  const named = items.map((item) => ({ ...item, by: item.by ?? names.get(users.get(item.id) ?? "") ?? null }))

  const groups: FeedGroup[] = ["talk", "note"]
  if (contactId && ["deals", "offers", "contracts"].some((scope) => viewer.can(scope))) groups.push("sale")
  if (contactId && viewer.can("invoices")) groups.push("money")
  if (viewer.can("bookings") || viewer.can("events")) groups.push("meet")
  if (contactId && viewer.can("campaigns")) groups.push("review")
  return { items: foldMessages(foldTalks(named), options.day), next, groups: FEED_GROUPS.filter((one) => groups.includes(one)) }
}
