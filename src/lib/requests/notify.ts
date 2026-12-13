/**
 * Who hears about a request, and what: «decide this» to the people of the
 * active step (or their deputies), the answer to the one who asked, a question
 * to the author and the author's answer back.
 *
 * One door for every notice — the bell, the browser push and the employees'
 * Telegram bot (there «decide this» is a card with buttons, lib/requests/telegram.ts).
 * Best effort and after the commit: a notice never decides a request.
 */
import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { recipientLocales } from "@/lib/contract-lifecycle/recipient-locales"
import { askedPeople } from "@/lib/requests/approvers"
import { settleRequestCards } from "@/lib/requests/telegram"
import { amountLabel, requestHeading } from "@/lib/requests/text"
import type { Locale } from "@/i18n/routing"

export const REQUEST_ENTITY = "approval_request"
type Notice = "to_decide" | "reminder" | "approved" | "rejected" | "question" | "answer"

const TEXT: Record<Locale, Record<Notice, (heading: string, person: string, text: string) => { title: string; message: string }>> = {
  az: {
    to_decide: (h, p, t) => ({ title: `Qərarınızı gözləyir: ${h}`, message: [p, t].filter(Boolean).join(" · ") }),
    reminder: (h, p, t) => ({ title: `Xatırlatma, qərar gözlənilir: ${h}`, message: [p, t].filter(Boolean).join(" · ") }),
    approved: (h, p) => ({ title: `Təsdiqləndi: ${h}`, message: `Qərar verən: ${p}` }),
    rejected: (h, p, t) => ({ title: `İmtina: ${h}`, message: `${p}: ${t}` }),
    question: (h, p, t) => ({ title: `Sual: ${h}`, message: `${p}: ${t}` }),
    answer: (h, p, t) => ({ title: `Cavab: ${h}`, message: `${p}: ${t}` }),
  },
  ru: {
    to_decide: (h, p, t) => ({ title: `Ждёт вашего решения: ${h}`, message: [p, t].filter(Boolean).join(" · ") }),
    reminder: (h, p, t) => ({ title: `Напоминание, ждёт решения: ${h}`, message: [p, t].filter(Boolean).join(" · ") }),
    approved: (h, p) => ({ title: `Одобрено: ${h}`, message: `Решение: ${p}` }),
    rejected: (h, p, t) => ({ title: `Отказ: ${h}`, message: `${p}: ${t}` }),
    question: (h, p, t) => ({ title: `Вопрос: ${h}`, message: `${p}: ${t}` }),
    answer: (h, p, t) => ({ title: `Ответ: ${h}`, message: `${p}: ${t}` }),
  },
  en: {
    to_decide: (h, p, t) => ({ title: `Waiting for your decision: ${h}`, message: [p, t].filter(Boolean).join(" · ") }),
    reminder: (h, p, t) => ({ title: `Reminder, waiting for a decision: ${h}`, message: [p, t].filter(Boolean).join(" · ") }),
    approved: (h, p) => ({ title: `Approved: ${h}`, message: `Decided by ${p}` }),
    rejected: (h, p, t) => ({ title: `Refused: ${h}`, message: `${p}: ${t}` }),
    question: (h, p, t) => ({ title: `Question: ${h}`, message: `${p}: ${t}` }),
    answer: (h, p, t) => ({ title: `Answer: ${h}`, message: `${p}: ${t}` }),
  },
}

interface NoticeRequest {
  id: string; createdBy: string; typeKey: string; typeName: string | null; title: string | null; periodStart: Date | null; periodEnd: Date | null; startTime: string | null; endTime: string | null
  amount: { toString(): string } | null; currency: string | null; status: string
  steps: Array<{ id: string; approverIds: string[] }>
}

async function readRequest(orgId: string, id: string): Promise<NoticeRequest | null> {
  return prisma.approvalRequest.findFirst({
    where: { id, organizationId: orgId },
    select: {
      id: true, createdBy: true, typeKey: true, typeName: true, title: true, periodStart: true, periodEnd: true, startTime: true, endTime: true, amount: true, currency: true, status: true,
      steps: { where: { status: "active" }, select: { id: true, approverIds: true } },
    },
  })
}

const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null

async function tell(orgId: string, request: NoticeRequest, notice: Notice, userIds: string[], person: string, text: string, idempotency?: string): Promise<void> {
  const localeOf = await recipientLocales(orgId, userIds)
  await Promise.allSettled(userIds.map((userId) => {
    const locale = localeOf(userId)
    const heading = requestHeading(locale, { ...request, periodStart: day(request.periodStart), periodEnd: day(request.periodEnd) })
    const words = (TEXT[locale] ?? TEXT.az)[notice](heading, person, notice === "to_decide" || notice === "reminder" ? (request.amount && request.currency ? amountLabel(locale, Number(request.amount.toString()), request.currency) : "") : text)
    return createNotification({
      organizationId: orgId,
      userId,
      type: notice === "approved" ? "success" : notice === "rejected" ? "warning" : "info",
      title: words.title,
      message: words.message,
      entityType: REQUEST_ENTITY,
      entityId: request.id,
      kind: `request.${notice === "reminder" ? "to_decide" : notice}`,
      push: true,
      ...(idempotency ? { idempotencyKey: idempotency } : {}),
    })
  }))
}

const nameOf = async (orgId: string, userId: string | null) =>
  (userId ? (await prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { name: true } }))?.name : null) ?? "—"

const quietly = async (work: () => Promise<void>) => {
  try {
    await work()
  } catch (error) {
    console.error("[requests] notice not written:", error instanceof Error ? error.name : typeof error)
  }
}

/** The active step's people are asked. Returns how many. */
export async function notifyStep(orgId: string, requestId: string, options: { reminder?: boolean; now?: Date } = {}): Promise<number> {
  let asked = 0
  await quietly(async () => {
    const request = await readRequest(orgId, requestId)
    const step = request?.steps[0]
    if (!request || request.status !== "pending" || !step) return
    const people = await askedPeople(prisma, orgId, step, request.createdBy, options.now ?? new Date())
    asked = people.length
    await tell(orgId, request, options.reminder ? "reminder" : "to_decide", people, await nameOf(orgId, request.createdBy), "")
  })
  return asked
}

/** After a decision: the next people are asked, or the author hears the answer; the others' cards close. */
export async function notifyDecision(orgId: string, requestId: string, decision: { status: "pending" | "approved" | "rejected"; deciderId: string; text: string | null }): Promise<void> {
  await settleRequestCards(orgId, requestId)
  if (decision.status === "pending") {
    await notifyStep(orgId, requestId)
    return
  }
  await quietly(async () => {
    const request = await readRequest(orgId, requestId)
    if (!request || request.createdBy === decision.deciderId) return
    await tell(orgId, request, decision.status as "approved" | "rejected", [request.createdBy], await nameOf(orgId, decision.deciderId), decision.text ?? "")
  })
}

export async function notifyTalk(orgId: string, requestId: string, kind: "question" | "answer", fromUserId: string, toUserId: string | null, text: string): Promise<void> {
  await quietly(async () => {
    const request = await readRequest(orgId, requestId)
    const to = kind === "question" ? request?.createdBy : toUserId
    if (!request || !to || to === fromUserId) return
    await tell(orgId, request, kind, [to], await nameOf(orgId, fromUserId), text)
  })
}
