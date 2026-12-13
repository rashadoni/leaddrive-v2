/**
 * A request on its way: sent, asked about, decided step by step, withdrawn.
 *
 * Every move locks the request's row first and reads the state under the lock,
 * so two presses — two people, or one person in the CRM and in Telegram — make
 * one decision. The caller names the step it saw: pressing «Təsdiqlə» twice
 * cannot pass the next person's step, even for somebody who stands on both.
 *
 * Notices and the bot's cards go after the commit (lib/requests/notify.ts).
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { resolveSteps, standingOn } from "@/lib/requests/approvers"
import type { RequestInput, RequestType } from "@/lib/requests/types"

export type RequestRefusal =
  | "NOT_FOUND"
  | "ALREADY_DECIDED"
  /** Somebody else decided this step while the screen was open. */
  | "STEP_MOVED"
  | "OWN_REQUEST"
  | "NOT_YOURS"
  | "TEXT_REQUIRED"
  | "NOBODY_DECIDES"

export class RequestError extends Error {
  constructor(readonly code: RequestRefusal) {
    super(code)
    this.name = "RequestError"
  }
}

export interface Person {
  userId: string
  role: string
}

export type Via = "crm" | "telegram"
export const TEXT_MAX = 2000
const dayOf = (value: string | undefined) => (value ? new Date(`${value}T00:00:00Z`) : null)
const clean = (text: string | undefined | null) => text?.trim().slice(0, TEXT_MAX) || null

export interface NewRequestFile {
  fileName: string
  fileKey: string
  fileSize: number
  mimeType: string
}

export async function createRequest(input: {
  orgId: string
  userId: string
  type: RequestType
  data: RequestInput
  currency: string
  files: NewRequestFile[]
  requestKey: string
  /** What the approval prepares; the caller has checked that the organization has the module. */
  after?: "payment" | "purchase" | null
  now?: Date
}): Promise<{ id: string; number: number; repeated: boolean }> {
  const { orgId, userId, type, data } = input
  const now = input.now ?? new Date()
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // the organization's row is the queue for numbers: no two requests share one
    await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${orgId} FOR UPDATE`
    const before = await tx.approvalRequest.findFirst({ where: { organizationId: orgId, createdBy: userId, requestKey: input.requestKey }, select: { id: true, number: true } })
    if (before) return { ...before, repeated: true }
    const amount = type.fields.amount !== "off" && data.amount ? data.amount : null
    const steps = await resolveSteps(tx, orgId, userId, type.steps, amount)
    if (steps.length === 0) throw new RequestError("NOBODY_DECIDES")
    const last = await tx.approvalRequest.aggregate({ where: { organizationId: orgId }, _max: { number: true } })
    const period = type.fields.period !== "off" && data.periodStart && data.periodEnd
    const request = await tx.approvalRequest.create({
      data: {
        organizationId: orgId,
        number: (last._max.number ?? 0) + 1,
        typeKey: type.key,
        typeName: type.name?.trim() || null,
        title: data.title?.trim().slice(0, 200) || null,
        note: type.fields.note !== "off" ? clean(data.note) : null,
        amount: amount === null ? null : new Prisma.Decimal(amount.toFixed(2)),
        currency: amount === null ? null : input.currency,
        date: type.fields.date !== "off" ? dayOf(data.date) : null,
        periodStart: period ? dayOf(data.periodStart) : null,
        periodEnd: period ? dayOf(data.periodEnd) : null,
        startTime: period && data.startTime ? data.startTime : null,
        endTime: period && data.startTime ? data.endTime : null,
        items: type.fields.items !== "off" ? ((data.items ?? []).map((item) => ({ name: item.name.trim().slice(0, 200), quantity: item.quantity })) as unknown as Prisma.InputJsonValue) : [],
        companyId: type.fields.customer !== "off" ? data.companyId || null : null,
        contactId: type.fields.customer !== "off" && !data.companyId ? data.contactId || null : null,
        remindDaily: type.remindDaily,
        createdBy: userId,
        requestKey: input.requestKey,
        after: input.after ?? null,
        createdAt: now,
      },
      select: { id: true, number: true },
    })
    await tx.approvalStep.createMany({
      data: steps.map((step, index) => ({
        organizationId: orgId,
        requestId: request.id,
        order: index + 1,
        who: step.who,
        approverIds: step.approverIds,
        status: index === 0 ? "active" : "waiting",
        activatedAt: index === 0 ? now : null,
      })),
    })
    if (type.fields.file !== "off" && input.files.length > 0) {
      await tx.approvalFile.createMany({ data: input.files.map((file) => ({ organizationId: orgId, requestId: request.id, ...file })) })
    }
    await tx.approvalEvent.create({ data: { organizationId: orgId, requestId: request.id, kind: "submitted", userId, via: "crm", createdAt: now } })
    return { ...request, repeated: false }
  })
}

interface LockedStep { id: string; order: number; who: string; approverIds: string[]; status: string }
interface Locked { id: string; createdBy: string; status: string; steps: LockedStep[] }

async function lockRequest(tx: Prisma.TransactionClient, orgId: string, id: string): Promise<Locked> {
  await tx.$queryRaw`SELECT "id" FROM "approval_requests" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
  const request = (await tx.approvalRequest.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, createdBy: true, status: true, steps: { orderBy: { order: "asc" }, select: { id: true, order: true, who: true, approverIds: true, status: true } } },
  })) as Locked | null
  if (!request) throw new RequestError("NOT_FOUND")
  return request
}

/** The active step, if it is the one the person saw and theirs to answer. */
async function standOn(tx: Prisma.TransactionClient, orgId: string, person: Person, request: Locked, stepId: string, now: Date) {
  // whoever has no place in the request is told it is not there
  if (request.status !== "pending") throw new RequestError("ALREADY_DECIDED")
  const active = request.steps.find((step) => step.status === "active")
  if (!active || active.id !== stepId) throw new RequestError("STEP_MOVED")
  const standing = await standingOn(tx, orgId, person, active, request.createdBy, now)
  if (!standing.ok) throw new RequestError(standing.reason)
  return { active, onBehalfOf: standing.onBehalfOf }
}

export interface Decided {
  requestId: string
  /** The whole request after this decision. */
  status: "pending" | "approved" | "rejected"
}

export async function decideRequest(input: { orgId: string; person: Person; requestId: string; stepId: string; decision: "approve" | "reject"; text?: string | null; via: Via; now?: Date }): Promise<Decided> {
  const { orgId, person, via } = input
  const now = input.now ?? new Date()
  const text = clean(input.text)
  if (input.decision === "reject" && !text) throw new RequestError("TEXT_REQUIRED")
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const request = await lockRequest(tx, orgId, input.requestId)
    const { active, onBehalfOf } = await standOn(tx, orgId, person, request, input.stepId, now)
    const outcome = input.decision === "approve" ? "approved" : "rejected"
    await tx.approvalStep.update({ where: { id: active.id }, data: { status: outcome, decidedBy: person.userId, onBehalfOf, decidedAt: now, via } })
    await tx.approvalEvent.create({ data: { organizationId: orgId, requestId: request.id, kind: outcome, userId: person.userId, text, via, createdAt: now } })
    const next = outcome === "approved" ? request.steps.find((step) => step.order > active.order && step.status === "waiting") : undefined
    if (next) {
      await tx.approvalStep.update({ where: { id: next.id }, data: { status: "active", activatedAt: now } })
      return { requestId: request.id, status: "pending" as const }
    }
    if (outcome === "rejected") await tx.approvalStep.updateMany({ where: { requestId: request.id, organizationId: orgId, status: "waiting" }, data: { status: "closed" } })
    await tx.approvalRequest.update({ where: { id: request.id }, data: { status: outcome, decidedAt: now } })
    return { requestId: request.id, status: outcome as "approved" | "rejected" }
  })
}

export async function askAboutRequest(input: { orgId: string; person: Person; requestId: string; stepId: string; text: string; via: Via; now?: Date }): Promise<void> {
  const now = input.now ?? new Date()
  const text = clean(input.text)
  if (!text) throw new RequestError("TEXT_REQUIRED")
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const request = await lockRequest(tx, input.orgId, input.requestId)
    await standOn(tx, input.orgId, input.person, request, input.stepId, now)
    await tx.approvalEvent.create({ data: { organizationId: input.orgId, requestId: request.id, kind: "question", userId: input.person.userId, text, via: input.via, createdAt: now } })
  })
}

/** The author's answer; returns who asked last, to be told. */
export async function answerRequest(input: { orgId: string; userId: string; requestId: string; text: string; via: Via; now?: Date }): Promise<{ askedBy: string | null }> {
  const now = input.now ?? new Date()
  const text = clean(input.text)
  if (!text) throw new RequestError("TEXT_REQUIRED")
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const request = await lockRequest(tx, input.orgId, input.requestId)
    if (request.createdBy !== input.userId) throw new RequestError("NOT_YOURS")
    if (request.status !== "pending") throw new RequestError("ALREADY_DECIDED")
    const question = await tx.approvalEvent.findFirst({ where: { requestId: request.id, organizationId: input.orgId, kind: "question" }, orderBy: { createdAt: "desc" }, select: { userId: true } })
    await tx.approvalEvent.create({ data: { organizationId: input.orgId, requestId: request.id, kind: "answer", userId: input.userId, text, via: input.via, createdAt: now } })
    return { askedBy: question?.userId ?? null }
  })
}

export async function withdrawRequest(input: { orgId: string; userId: string; requestId: string; now?: Date }): Promise<void> {
  const now = input.now ?? new Date()
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const request = await lockRequest(tx, input.orgId, input.requestId)
    if (request.createdBy !== input.userId) throw new RequestError("NOT_YOURS")
    if (request.status !== "pending") throw new RequestError("ALREADY_DECIDED")
    await tx.approvalStep.updateMany({ where: { requestId: request.id, organizationId: input.orgId, status: { in: ["active", "waiting"] } }, data: { status: "closed" } })
    await tx.approvalRequest.update({ where: { id: request.id }, data: { status: "withdrawn", decidedAt: now } })
    await tx.approvalEvent.create({ data: { organizationId: input.orgId, requestId: request.id, kind: "withdrawn", userId: input.userId, via: "crm", createdAt: now } })
  })
}
