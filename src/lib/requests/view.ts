/**
 * Who sees which requests, and a request as the screens, the bot and the
 * notices read it.
 *
 * A request may be about somebody's health or money, so it is seen by the one
 * who asks, by the people of the steps it has reached (and their deputies while
 * they are away) and by administrators — not by everybody with the section.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { standingOn, type Standing } from "@/lib/requests/approvers"
import type { RequestItem } from "@/lib/requests/types"

export interface RequestReader {
  orgId: string
  userId: string
  role: string
}

export const REQUEST_TABS = ["waiting", "mine", "all"] as const
export type RequestTab = (typeof REQUEST_TABS)[number]
export const REQUEST_PAGE = 30
export const REQUEST_MAX = 300
const isRequestAdmin = (role: string) => role === "admin" || role === "superadmin"

/** Whose place this person holds today: their own and that of everybody they stand in for. */
async function placesOf(reader: RequestReader, now: Date): Promise<string[]> {
  const rows = (await prisma.userApprovalDelegate.findMany({
    where: { organizationId: reader.orgId, toUserId: reader.userId, isActive: true, startDate: { lte: now }, endDate: { gte: now } },
    select: { fromUserId: true },
  })) as Array<{ fromUserId: string }>
  return [...new Set([reader.userId, ...rows.map((row) => row.fromUserId)])]
}

export async function visibleRequests(reader: RequestReader, now: Date): Promise<Prisma.ApprovalRequestWhereInput> {
  if (isRequestAdmin(reader.role)) return { organizationId: reader.orgId }
  return {
    organizationId: reader.orgId,
    OR: [
      { createdBy: reader.userId },
      { steps: { some: { status: { in: ["active", "approved", "rejected"] }, approverIds: { hasSome: await placesOf(reader, now) } } } },
      { steps: { some: { decidedBy: reader.userId } } },
    ],
  }
}

/** Waits for this very person. An administrator can decide any request, but is asked only about their own steps. */
export async function waitingRequests(reader: RequestReader, now: Date): Promise<Prisma.ApprovalRequestWhereInput> {
  const admin = isRequestAdmin(reader.role)
  return {
    organizationId: reader.orgId,
    status: "pending",
    steps: { some: { status: "active", approverIds: { hasSome: await placesOf(reader, now) } } },
    ...(admin ? { OR: [{ createdBy: { not: reader.userId } }, { steps: { some: { status: "active", approverIds: { has: reader.userId } } } }] } : { createdBy: { not: reader.userId } }),
  }
}

const REQUEST_SELECT = {
  id: true, number: true, typeKey: true, typeName: true, title: true, note: true, amount: true, currency: true, date: true, periodStart: true, periodEnd: true, startTime: true, endTime: true,
  items: true, status: true, createdBy: true, createdAt: true, decidedAt: true, after: true, outcomeKind: true, outcomeId: true, signDocumentId: true,
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
  steps: { orderBy: { order: "asc" as const }, select: { id: true, order: true, who: true, approverIds: true, status: true, decidedBy: true, onBehalfOf: true, decidedAt: true, via: true } },
  events: { orderBy: { createdAt: "asc" as const }, take: 200, select: { id: true, kind: true, userId: true, text: true, via: true, createdAt: true } },
  files: { orderBy: { createdAt: "asc" as const }, select: { id: true, fileName: true, fileSize: true, mimeType: true } },
}

interface Row {
  id: string; number: number; typeKey: string; typeName: string | null; title: string | null; note: string | null
  amount: { toString(): string } | null; currency: string | null; date: Date | null; periodStart: Date | null; periodEnd: Date | null; startTime: string | null; endTime: string | null
  items: unknown; status: string; createdBy: string; createdAt: Date; decidedAt: Date | null
  after: string | null; outcomeKind: string | null; outcomeId: string | null; signDocumentId: string | null
  company: { id: string; name: string } | null; contact: { id: string; fullName: string } | null
  steps: Array<{ id: string; order: number; who: string; approverIds: string[]; status: string; decidedBy: string | null; onBehalfOf: string | null; decidedAt: Date | null; via: string | null }>
  events: Array<{ id: string; kind: string; userId: string | null; text: string | null; via: string | null; createdAt: Date }>
  files: Array<{ id: string; fileName: string; fileSize: number; mimeType: string }>
}

export interface RequestPerson { id: string; name: string | null }
export interface RequestStepView {
  id: string
  who: string
  status: "waiting" | "active" | "approved" | "rejected" | "closed"
  people: RequestPerson[]
  decidedBy: RequestPerson | null
  onBehalfOf: RequestPerson | null
  decidedAt: string | null
}
export interface RequestView {
  id: string
  number: number
  typeKey: string
  typeName: string | null
  title: string | null
  note: string | null
  amount: number | null
  currency: string | null
  date: string | null
  periodStart: string | null
  periodEnd: string | null
  startTime: string | null
  endTime: string | null
  items: RequestItem[]
  customer: { kind: "company" | "contact"; id: string; name: string } | null
  status: "pending" | "approved" | "rejected" | "withdrawn"
  author: RequestPerson
  createdAt: string
  decidedAt: string | null
  steps: RequestStepView[]
  files: Array<{ id: string; fileName: string; fileSize: number; mimeType: string }>
  events: Array<{ id: string; kind: string; person: RequestPerson | null; text: string | null; via: string | null; at: string }>
  /** The step this reader answers now. */
  stepId: string | null
  may: { decide: boolean; answer: boolean; withdraw: boolean; sign: boolean }
  /** What the approval prepares, and — once it did — what exactly. */
  after: "payment" | "purchase" | null
  outcome: { kind: "payment_order" | "purchase_request"; id: string; number: string } | null
  signDocumentId: string | null
}

const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null

async function toViews(reader: RequestReader, rows: Row[], now: Date): Promise<RequestView[]> {
  const ids = [...new Set(rows.flatMap((row) => [row.createdBy, ...row.steps.flatMap((s) => [...s.approverIds, s.decidedBy, s.onBehalfOf]), ...row.events.map((e) => e.userId)]))].filter((id): id is string => Boolean(id))
  const people = ids.length > 0 ? ((await prisma.user.findMany({ where: { organizationId: reader.orgId, id: { in: ids } }, select: { id: true, name: true } })) as RequestPerson[]) : []
  const names = new Map(people.map((p) => [p.id, p.name]))
  const person = (id: string | null): RequestPerson | null => (id ? { id, name: names.get(id) ?? null } : null)
  return Promise.all(rows.map(async (row) => {
    const active = row.status === "pending" ? row.steps.find((s) => s.status === "active") : undefined
    const standing: Standing = active ? await standingOn(prisma, reader.orgId, reader, active, row.createdBy, now) : { ok: false, reason: "NOT_YOURS" }
    const mine = row.createdBy === reader.userId
    const lastTalk = [...row.events].reverse().find((e) => e.kind === "question" || e.kind === "answer")
    return {
      id: row.id, number: row.number, typeKey: row.typeKey, typeName: row.typeName, title: row.title, note: row.note,
      amount: row.amount === null ? null : Number(row.amount.toString()), currency: row.currency,
      date: day(row.date), periodStart: day(row.periodStart), periodEnd: day(row.periodEnd), startTime: row.startTime, endTime: row.endTime,
      items: Array.isArray(row.items) ? (row.items as RequestItem[]) : [],
      customer: row.company ? { kind: "company" as const, id: row.company.id, name: row.company.name } : row.contact ? { kind: "contact" as const, id: row.contact.id, name: row.contact.fullName } : null,
      status: row.status as RequestView["status"],
      author: person(row.createdBy)!, createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null,
      steps: row.steps.map((s) => ({
        id: s.id, who: s.who, status: s.status as RequestStepView["status"], people: s.approverIds.map((id) => person(id)!), decidedBy: person(s.decidedBy), onBehalfOf: person(s.onBehalfOf), decidedAt: s.decidedAt?.toISOString() ?? null,
      })),
      files: row.files,
      events: row.events.map((e) => ({ id: e.id, kind: e.kind, person: person(e.userId), text: e.text, via: e.via, at: e.createdAt.toISOString() })),
      stepId: standing.ok ? (active?.id ?? null) : null,
      may: { decide: standing.ok, answer: mine && row.status === "pending" && lastTalk?.kind === "question", withdraw: mine && row.status === "pending", sign: row.status === "approved" && (mine || isRequestAdmin(reader.role) || row.steps.some((s) => s.decidedBy === reader.userId)) },
      after: row.after === "payment" || row.after === "purchase" ? row.after : null,
      outcome: row.outcomeKind && row.outcomeId ? { kind: row.outcomeKind as "payment_order" | "purchase_request", id: row.outcomeId, number: row.events.find((e) => e.kind === row.outcomeKind)?.text ?? "" } : null,
      signDocumentId: row.signDocumentId,
    }
  }))
}

export async function loadRequest(reader: RequestReader, id: string, now: Date = new Date()): Promise<RequestView | null> {
  const row = (await prisma.approvalRequest.findFirst({ where: { AND: [{ id }, await visibleRequests(reader, now)] }, select: REQUEST_SELECT })) as Row | null
  return row ? (await toViews(reader, [row], now))[0] : null
}

export async function listRequests(reader: RequestReader, input: { tab: RequestTab; typeKey?: string | null; limit: number; now?: Date }): Promise<{ rows: RequestView[]; more: boolean; counts: { waiting: number; mine: number } }> {
  const now = input.now ?? new Date()
  const limit = Math.min(Math.max(input.limit, 1), REQUEST_MAX)
  const waiting = await waitingRequests(reader, now)
  const scope: Prisma.ApprovalRequestWhereInput = input.tab === "waiting" ? waiting : input.tab === "mine" ? { organizationId: reader.orgId, createdBy: reader.userId } : await visibleRequests(reader, now)
  const where: Prisma.ApprovalRequestWhereInput = { AND: [scope, input.typeKey ? { typeKey: input.typeKey } : {}] }
  const [rows, waitingCount, mineCount] = await Promise.all([
    prisma.approvalRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: limit + 1, select: REQUEST_SELECT }) as unknown as Promise<Row[]>,
    prisma.approvalRequest.count({ where: waiting }),
    prisma.approvalRequest.count({ where: { organizationId: reader.orgId, createdBy: reader.userId, status: "pending" } }),
  ])
  return { rows: await toViews(reader, rows.slice(0, limit), now), more: rows.length > limit, counts: { waiting: waitingCount, mine: mineCount } }
}
