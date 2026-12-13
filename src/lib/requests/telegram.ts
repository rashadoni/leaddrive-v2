/**
 * A request in the employees' Telegram bot: a card with «Təsdiqlə», «İmtina»,
 * «Sual ver». The decision is the CRM's own (lib/requests/store.ts): who may
 * press is checked at the press, not when the card went out.
 *
 * «İmtina» and «Sual ver» wait for the person's next message — a refusal
 * without a reason is not taken anywhere, so it is not taken here either.
 *
 * One card = one TelegramStaffAction row (kind "approval_request"): pending →
 * awaiting_text → running → done, or answered when somebody else decided.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { APP_URL } from "@/lib/domains"
import { editMessageText, sendMessage, type InlineButton } from "@/lib/telegram-staff/bot-api"
import { decryptBotToken } from "@/lib/telegram-staff/bot-config"
import { loadStaffActor } from "@/lib/telegram-staff/actor"
import { askAboutRequest, decideRequest, RequestError } from "@/lib/requests/store"
import { loadRequest, type RequestView } from "@/lib/requests/view"
import { amountLabel, dayLabel, periodLabel, requestHeading, workingDaysLabel } from "@/lib/requests/text"

export const REQUEST_CARD_KIND = "approval_request"
const CARD_TTL_MS = 30 * 24 * 3600_000
const TEXT_TTL_MS = 30 * 60_000
const OPEN = ["pending", "awaiting_text"]

/** The bot speaks Azerbaijani (owner 2026-10-25). */
const T = {
  approve: "✅ Təsdiqlə", reject: "İmtina", ask: "Sual ver", open: "CRM-də aç",
  customer: "Müştəri", file: "Fayl", already: "artıq təsdiqləyib", date: "Tarix", items: "Siyahı",
  reason: "✏️ İmtinanın səbəbini bir mesajla yazın.", question: "✏️ Sualınızı bir mesajla yazın.",
  approved: "✅ Təsdiqlədiniz", rejected: "İmtina etdiniz", asked: "Sualınız göndərildi.",
  next: "Növbəti şəxsə bildiriş getdi.", settled: "Bu sorğuya artıq baxılıb.", gone: "Bu artıq aktual deyil.",
  notYours: "Bu sizin kartınız deyil.", notAllowed: "Bu sorğuya qərar vermək hüququnuz yoxdur.", own: "Öz sorğunuza qərar verə bilməzsiniz.", failed: "Alınmadı, CRM-də yoxlayın.",
}

interface LinkRow { id: string; organizationId: string; userId: string; chatId: string; linkedAt: Date }
interface CardPayload { requestId: string; stepId: string; chatId: string; text: string; messageId?: number; wants?: "reject" | "ask" }

function readPayload(value: unknown): CardPayload | null {
  const p = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  return typeof p.requestId === "string" && typeof p.stepId === "string" && typeof p.chatId === "string" && typeof p.text === "string" ? (p as unknown as CardPayload) : null
}

const urlOf = (requestId: string) => `${APP_URL.replace(/\/$/, "")}/requests/${encodeURIComponent(requestId)}`
const openButton = (requestId: string): InlineButton[][] => [[{ text: T.open, url: urlOf(requestId) }]]
const buttons = (actionId: string, requestId: string): InlineButton[][] => [
  [{ text: T.approve, callback_data: `r:${actionId}:ok` }, { text: T.reject, callback_data: `r:${actionId}:no` }, { text: T.ask, callback_data: `r:${actionId}:q` }],
  ...openButton(requestId),
]

/** Plain text: the bot sends no markup, so nothing an author wrote is read as one. */
export function requestCardText(request: RequestView, now: Date = new Date()): string {
  const year = now.getUTCFullYear()
  const lines = [requestHeading("az", request, now)]
  if (request.amount !== null && request.currency) lines.push(amountLabel("az", request.amount, request.currency))
  lines.push(request.author.name ?? "—")
  if (request.periodStart && request.periodEnd) {
    if (request.title) lines.push(periodLabel("az", request.periodStart, request.periodEnd, year, { start: request.startTime, end: request.endTime }))
    if (!request.startTime) lines.push(workingDaysLabel("az", request.periodStart, request.periodEnd))
  }
  if (request.date) lines.push(`${T.date}: ${dayLabel("az", request.date, year)}`)
  if (request.customer) lines.push(`${T.customer}: ${request.customer.name}`)
  if (request.items.length) lines.push(`${T.items}: ${request.items.slice(0, 10).map((item) => `${item.name} × ${item.quantity}`).join(", ")}${request.items.length > 10 ? "…" : ""}`)
  if (request.note) lines.push("", request.note.length > 900 ? `${request.note.slice(0, 900)}…` : request.note)
  for (const step of request.steps.filter((s) => s.status === "approved")) lines.push(`${step.decidedBy?.name ?? "—"} ${T.already}.`)
  if (request.files.length) lines.push(`${T.file}: ${request.files.map((file) => file.fileName).join(", ")}`)
  return lines.join("\n")
}

/**
 * The card for one asked person, in place of the bell's plain copy. True when
 * it went; false — no bot, not linked, or no longer theirs to decide.
 * Called inside the tenant scope (telegram-staff/notify.ts).
 */
export async function sendRequestCard(orgId: string, userId: string, requestId: string, now: Date = new Date()): Promise<boolean> {
  const link = await prisma.telegramStaffLink.findFirst({
    where: { organizationId: orgId, userId, bot: { isActive: true } },
    select: { id: true, chatId: true, bot: { select: { tokenCiphertext: true } }, user: { select: { role: true } } },
  })
  if (!link) return false
  const request = await loadRequest({ orgId, userId, role: link.user.role }, requestId, now)
  if (!request?.may.decide || !request.stepId) return false
  const payload: CardPayload = { requestId, stepId: request.stepId, chatId: link.chatId, text: requestCardText(request, now) }
  const row = await prisma.telegramStaffAction.create({
    data: { organizationId: orgId, linkId: link.id, kind: REQUEST_CARD_KIND, payload: payload as object, expiresAt: new Date(now.getTime() + CARD_TTL_MS) },
    select: { id: true },
  })
  try {
    const message = await sendMessage(decryptBotToken(orgId, link.bot.tokenCiphertext), link.chatId, payload.text, buttons(row.id, requestId))
    await prisma.telegramStaffAction.update({ where: { id: row.id }, data: { payload: { ...payload, messageId: message.message_id } as object } })
    return true
  } catch (error) {
    await prisma.telegramStaffAction.update({ where: { id: row.id }, data: { status: "failed", error: (error instanceof Error ? error.message : "send failed").slice(0, 300) } })
    return false
  }
}

/** A decided or withdrawn step: its open cards stop offering the buttons. Never throws. */
export async function settleRequestCards(orgId: string, requestId: string): Promise<void> {
  try {
    await runWithTenant(orgId, async () => {
      const open = await prisma.telegramStaffAction.findMany({
        where: { organizationId: orgId, kind: REQUEST_CARD_KIND, status: { in: OPEN }, payload: { path: ["requestId"], equals: requestId } },
        select: { id: true, payload: true, link: { select: { bot: { select: { tokenCiphertext: true } } } } },
      })
      for (const row of open) {
        const claimed = await prisma.telegramStaffAction.updateMany({ where: { id: row.id, status: { in: OPEN } }, data: { status: "answered", decidedAt: new Date() } })
        const payload = readPayload(row.payload)
        if (claimed.count !== 1 || !payload?.messageId) continue
        await editMessageText(decryptBotToken(orgId, row.link.bot.tokenCiphertext), payload.chatId, payload.messageId, `${payload.text}\n\n— ${T.settled}`, openButton(requestId)).catch(() => undefined)
      }
    })
  } catch (error) {
    console.error("[requests] cards not settled:", error instanceof Error ? error.name : typeof error)
  }
}

export interface RequestPress {
  toast?: string
  card?: { text: string; buttons?: InlineButton[][] }
}

const refusalWords = (error: unknown) =>
  error instanceof RequestError
    ? { NOT_FOUND: T.gone, ALREADY_DECIDED: T.settled, STEP_MOVED: T.settled, OWN_REQUEST: T.own, NOT_YOURS: T.notAllowed, TEXT_REQUIRED: T.reason, NOBODY_DECIDES: T.notAllowed }[error.code]
    : T.failed

async function act(link: LinkRow, card: { id: string }, payload: CardPayload, what: "approve" | "reject" | "ask", text: string | null, now: Date): Promise<RequestPress> {
  const orgId = link.organizationId
  const loaded = await loadStaffActor(link, "approvals")
  const back = (status: string, words: string): Promise<RequestPress> =>
    prisma.telegramStaffAction.update({ where: { id: card.id }, data: { status, decidedAt: now } }).then(() => ({ toast: words }))
  if (!loaded.ok) return back("pending", T.notAllowed)
  const person = { userId: loaded.actor.userId, role: loaded.actor.role }
  // lazy: notify.ts sends cards through this file
  const { notifyDecision, notifyTalk } = await import("@/lib/requests/notify")
  const { settleOutcome } = await import("@/lib/requests/outcome")
  try {
    if (what === "ask") {
      await askAboutRequest({ orgId, person, requestId: payload.requestId, stepId: payload.stepId, text: text ?? "", via: "telegram", now })
      await prisma.telegramStaffAction.update({ where: { id: card.id }, data: { status: "pending", decidedAt: null, payload: { ...payload, wants: undefined } as object } })
      await notifyTalk(orgId, payload.requestId, "question", person.userId, null, text ?? "")
      return { toast: T.asked, card: { text: payload.text, buttons: buttons(card.id, payload.requestId) } }
    }
    const decided = await decideRequest({ orgId, person, requestId: payload.requestId, stepId: payload.stepId, decision: what, text, via: "telegram", now })
    await prisma.telegramStaffAction.update({ where: { id: card.id }, data: { status: "done", resultId: payload.requestId, decidedAt: now } })
    if (decided.status === "approved") await settleOutcome(orgId, payload.requestId, now)
    await notifyDecision(orgId, payload.requestId, { status: decided.status, deciderId: person.userId, text })
    const words = what === "approve" ? `${T.approved}${decided.status === "pending" ? `. ${T.next}` : ""}` : `${T.rejected}: ${text}`
    return { toast: what === "approve" ? T.approved : T.rejected, card: { text: `${payload.text}\n\n${words}`, buttons: openButton(payload.requestId) } }
  } catch (error) {
    if (!(error instanceof RequestError)) {
      console.error("[requests] telegram decision failed:", error instanceof Error ? error.name : typeof error)
      return back("pending", T.failed)
    }
    const words = refusalWords(error)
    if (error.code === "NOT_YOURS" || error.code === "OWN_REQUEST" || error.code === "TEXT_REQUIRED") return back("pending", words)
    await prisma.telegramStaffAction.update({ where: { id: card.id }, data: { status: "answered", decidedAt: now } })
    return { toast: words, card: { text: `${payload.text}\n\n— ${words}`, buttons: openButton(payload.requestId) } }
  }
}

/** A press on a card, inside the bot's tenant scope. */
export async function pressRequestCard(input: { link: LinkRow; actionId: string; choice: "ok" | "no" | "q"; now: Date }): Promise<RequestPress> {
  const { link, now } = input
  const orgId = link.organizationId
  const card = await prisma.telegramStaffAction.findFirst({ where: { id: input.actionId, organizationId: orgId, kind: REQUEST_CARD_KIND }, select: { id: true, linkId: true, status: true, expiresAt: true, payload: true } })
  const payload = card ? readPayload(card.payload) : null
  if (!card || !payload) return { toast: T.gone }
  if (card.linkId !== link.id) return { toast: T.notYours }
  if (!OPEN.includes(card.status) || card.expiresAt <= now) return { toast: T.settled }
  if (input.choice === "ok") {
    const claimed = await prisma.telegramStaffAction.updateMany({ where: { id: card.id, status: { in: OPEN } }, data: { status: "running", decidedAt: now } })
    return claimed.count === 1 ? act(link, card, payload, "approve", null, now) : { toast: T.settled }
  }
  const wants = input.choice === "no" ? "reject" : "ask"
  // one text is awaited at a time, whatever card it is for
  await prisma.telegramStaffAction.updateMany({ where: { organizationId: orgId, linkId: link.id, status: "awaiting_text", id: { not: card.id } }, data: { status: "pending" } })
  const claimed = await prisma.telegramStaffAction.updateMany({ where: { id: card.id, status: { in: OPEN } }, data: { status: "awaiting_text", decidedAt: now, payload: { ...payload, wants } as object } })
  if (claimed.count !== 1) return { toast: T.settled }
  return { card: { text: `${payload.text}\n\n${wants === "reject" ? T.reason : T.question}`, buttons: buttons(card.id, payload.requestId) } }
}

/** The message after «İmtina» or «Sual ver»: the reason or the question. Null — nothing was awaited. */
export async function takeRequestText(input: { link: LinkRow; text: string; now: Date }): Promise<(RequestPress & { chatId: string; messageId?: number }) | null> {
  const { link, now } = input
  const waiting = await prisma.telegramStaffAction.findFirst({
    where: { organizationId: link.organizationId, linkId: link.id, kind: REQUEST_CARD_KIND, status: "awaiting_text", decidedAt: { gt: new Date(now.getTime() - TEXT_TTL_MS) } },
    orderBy: { decidedAt: "desc" },
    select: { id: true, payload: true },
  })
  const payload = waiting ? readPayload(waiting.payload) : null
  if (!waiting || !payload?.wants || !input.text.trim()) return null
  const claimed = await prisma.telegramStaffAction.updateMany({ where: { id: waiting.id, status: "awaiting_text" }, data: { status: "running" } })
  if (claimed.count !== 1) return null
  return { ...(await act(link, waiting, payload, payload.wants, input.text.trim(), now)), chatId: payload.chatId, messageId: payload.messageId }
}
