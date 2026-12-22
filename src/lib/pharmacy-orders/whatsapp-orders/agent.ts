import { shownProductName } from "@/lib/voice-agent/pharmacy/shown-product-name"
import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"

import { correctedOrderText } from "@/lib/pharmacy-orders/order-text"
import { runWithTenant } from "@/lib/rls-context"
import { phoneOrderLabel, type PhoneOrderCatalog, type PhoneOrderLineInput, type PhoneOrderSaveResult } from "@/lib/voice-agent/pharmacy/phone-orders"
import { activePromotion, catalogExpiry, catalogStock, inboundPilotConfigSchema, isLineGrant, listPrice, phoneOrderCatalog,
  type InboundPilotCatalog, type InboundPilotConfig } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import type { ChatOrderCall } from "@/lib/voice-agent/pharmacy/zeytun-inbound-host"
import type { LearnedNames } from "@/lib/voice-agent/pharmacy/zeytun-learned-names"
import type { PharmacyAssortment } from "@/lib/voice-agent/pharmacy/zeytun-pharmacy-assortment"
import type { PharmacyCandidate } from "@/lib/voice-agent/pharmacy/zeytun-pharmacy-identity"
import { TRANSCRIPT_LINE_MARK } from "@/lib/voice-agent/pharmacy/zeytun-transcript-recovery"

import { replyText, type ChatModel, type GeminiContent, type GeminiPart } from "./model"
import { CHAT_ORDER_PHOTOS, type ChatOrderPhoto } from "./photo"
import { acceptedText, CHAT_ORDER_TOOLS, CHAT_REVIEW_RULES, chatOrderRules, chatOrderContext, MANAGER_MARK, NO_ANSWER_TEXT, REVIEW_TEXT,
  type ContextLine } from "./prompt"
import { recordPharmacyReview, reviewOrderWhere } from "./review"
import { chatOrderKey, senderPhone } from "./setting"

/**
 * Orders written in WhatsApp (owner 2026-11-28: «Да, строй»). The webhook hands a message on a number
 * that takes orders to this agent (hand-over.ts); the jobs process answers it (cron route
 * zeytun-whatsapp-orders). One conversation at a time, a burst of messages answered once: the model
 * reads the chat since the order began, searches 1C's catalog the line's way (typed: written words),
 * saves the order through the line's own writer and answers in the chat. The pharmacy's confirmation
 * finishes the order and tells the managers, as the end of a call does.
 *
 * The same agent reads the pharmacy's answer to the list of a call's order (review.ts, owner 2026-12-13):
 * the order is then the call's own, a save is the pharmacy's correction of it, and the updated list goes
 * back into the chat written by code (order-text.ts).
 */

/** A burst of messages is answered once: the agent waits this long after the last one. */
export const CHAT_ORDER_QUIET_MS = 4_000
/** A finished order this long untouched takes no more lines: the next message starts a new order. */
export const CHAT_ORDER_SETTLED_MS = 2 * 60 * 60_000
/** An order the pharmacy never confirmed goes to the managers, marked unfinished, after this long quiet. */
export const CHAT_ORDER_UNFINISHED_NOTICE_MS = 30 * 60_000
/** One round of the model at its slowest (model.ts: a request and its one repeat); the lease is renewed before every round. */
const LEASE_MS = 150_000
/**
 * The model gave nothing (its request was already repeated once, model.ts): the chat is held this long and
 * answered again from the start; the pharmacy is told a person will answer only when that fails too. Owner,
 * 2026-12-21, on TS-1024's «hazırda cavab verə bilmirəm»: «Да, добавь».
 */
export const CHAT_ORDER_RETRY_MS = 60_000
const MAX_ROUNDS = 8
const MAX_HISTORY = 30
/** A list of thirty lines with prices fits; WhatsApp itself takes 4096. */
const MAX_REPLY_CHARS = 3500
const CANDIDATES = 6

export type ChatOrderHost = {
  loadConfig(): Promise<unknown>
  loadCatalog(config: InboundPilotConfig): Promise<InboundPilotCatalog>
  findPharmacies(config: InboundPilotConfig, phoneE164: string): Promise<PharmacyCandidate[]>
  learnedNames?: (config: InboundPilotConfig) => LearnedNames | null
  saveChatOrder?: (config: InboundPilotConfig, chat: ChatOrderCall, catalog: PhoneOrderCatalog, lines: PhoneOrderLineInput[],
    pharmacy: string | undefined, final: boolean) => Promise<PhoneOrderSaveResult | null>
  cancelChatOrder?: (config: InboundPilotConfig, chat: ChatOrderCall) => Promise<"cancelled" | "already_reviewed">
  chatAssortment?: (config: InboundPilotConfig, chat: ChatOrderCall) => PharmacyAssortment | null
}

export type ChatOrderAgentDeps = {
  db: PrismaClient
  host: ChatOrderHost
  /** The company the agent speaks for (the line's «company name»); "" or absent — the code's own. */
  company?: (organizationId: string) => Promise<string>
  /** The organization's model, or null when it may not use one now (no key, budget). */
  model: (organizationId: string) => Promise<ChatModel | null>
  /** Sends the agent's answer into the conversation; whether it went. */
  reply: (input: { organizationId: string; conversationId: string; channelConfigId: string; to: string; body: string
    contactId: string | null; leadId: string | null }) => Promise<boolean>
  /** Managers hear of the order (manager-notice.ts announceCallOrder). */
  announce: (organizationId: string, providerCallId: string) => Promise<unknown>
  /** The inbox team is called: the message is for a person. */
  needsPerson?: (organizationId: string, conversationId: string) => Promise<unknown>
  /** A photo the pharmacy sent, as the model takes it (photo.ts); null — it cannot be shown. Absent: no photo is. */
  photo?: (organizationId: string, mediaUrl: string | null) => Promise<ChatOrderPhoto | null>
  now?: () => number
}

export type ChatOrderTurn = { conversationId: string
  status: "answered" | "silent" | "person" | "manager" | "no_model" | "retrying" | "no_answer" | "send_failed" | "nothing_new" }

type SessionRow = { id: string; conversationId: string; channelConfigId: string; orderSeq: number; orderStartedAt: Date | null; handledAt: Date | null
  lastTurn: { status?: unknown } | null }

/** Answers every conversation that waited quietly long enough; then tells managers of orders left unfinished. */
export async function runChatOrders(deps: ChatOrderAgentDeps, options: { limit?: number } = {}) {
  const now = deps.now ?? Date.now
  const parsed = inboundPilotConfigSchema.safeParse(await deps.host.loadConfig().catch(() => null))
  if (!parsed.success || !isLineGrant(parsed.data) || !parsed.data.orderOrganizationId) return { status: "not_configured" as const, turns: [], waiting: 0 }
  const config = parsed.data
  const orgId = config.orderOrganizationId!
  const quietSince = new Date(now() - CHAT_ORDER_QUIET_MS)
  const due = await runWithTenant(orgId, () => deps.db.$queryRaw<SessionRow[]>`
    SELECT id, "conversationId", "channelConfigId", "orderSeq", "orderStartedAt", "handledAt", "lastTurn" FROM pharmacy_chat_sessions
    WHERE "organizationId" = ${orgId} AND "pendingAt" IS NOT NULL AND "pendingAt" <= ${quietSince}
      AND ("handledAt" IS NULL OR "handledAt" < "pendingAt") AND ("leaseUntil" IS NULL OR "leaseUntil" < ${new Date(now())})
    ORDER BY "pendingAt" LIMIT ${options.limit ?? 20}`)
  const turns: ChatOrderTurn[] = []
  for (const session of due) {
    const claimed = await runWithTenant(orgId, () => deps.db.pharmacyChatSession.updateMany({
      where: { id: session.id, organizationId: orgId, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date(now()) } }] },
      data: { leaseUntil: new Date(now() + LEASE_MS) },
    }))
    if (claimed.count !== 1) continue
    let next: Partial<Pick<SessionRow, "orderSeq" | "orderStartedAt" | "handledAt">> = {}
    // How the turn ended, kept on the session: the journal of the process is not always there to ask.
    let lastTurn: Record<string, unknown> = { status: "failed" }
    try {
      const turn = await answerConversation(deps, config, orgId, session)
      next = turn.session
      turns.push(turn.result)
      lastTurn = { status: turn.result.status, ...turn.note }
    } catch (error) {
      lastTurn = { status: "failed", error: error instanceof Error ? error.name : typeof error }
    } finally {
      console.log("[whatsapp-orders] turn", JSON.stringify(lastTurn))
      await runWithTenant(orgId, () => deps.db.pharmacyChatSession.updateMany({
        where: { id: session.id, organizationId: orgId },
        // A turn to be tried again holds the chat until then: what the pharmacy writes meanwhile is answered with it.
        data: { ...next, leaseUntil: lastTurn.status === "retrying" ? new Date(now() + CHAT_ORDER_RETRY_MS) : null, lastTurn: { ...lastTurn, at: new Date(now()).toISOString() } as Prisma.InputJsonObject },
      })).catch(() => undefined)
    }
  }
  await announceUnfinished(deps, orgId).catch(() => undefined)
  // A message that came while its chat was being answered: the chat waits again, and the caller runs once more
  // (the cron route) instead of leaving it to the quarter-hour. A chat another run holds is that run's.
  const [left] = await runWithTenant(orgId, () => deps.db.$queryRaw<{ waiting: bigint }[]>`
    SELECT count(*) AS waiting FROM pharmacy_chat_sessions
    WHERE "organizationId" = ${orgId} AND "pendingAt" IS NOT NULL AND ("handledAt" IS NULL OR "handledAt" < "pendingAt")
      AND ("leaseUntil" IS NULL OR "leaseUntil" < ${new Date(now())})`)
  return { status: "ran" as const, turns, waiting: Number(left?.waiting ?? 0) }
}

/** Orders the pharmacy never confirmed, quiet long enough: the managers get them, marked unfinished (announceCallOrder). */
async function announceUnfinished(deps: ChatOrderAgentDeps, orgId: string) {
  const now = deps.now ?? Date.now
  const left = await runWithTenant(orgId, () => deps.db.pharmacyPhoneOrder.findMany({
    where: { organizationId: orgId, source: "whatsapp", status: "pending_review", finishedOnCallAt: null,
      managerNotice: { equals: Prisma.DbNull }, updatedAt: { lt: new Date(now() - CHAT_ORDER_UNFINISHED_NOTICE_MS) } },
    select: { providerCallId: true }, take: 20,
  }))
  for (const order of left) await deps.announce(orgId, order.providerCallId).catch(() => undefined)
}

type MessageRow = { id: string; direction: string; body: string; createdAt: Date; metadata: unknown; messageType: string
  mediaUrl?: string | null }

const fromAgent = (message: MessageRow) => {
  const metadata = message.metadata && typeof message.metadata === "object" ? message.metadata as Record<string, unknown> : {}
  return metadata.pharmacyChatOrder === true
}

async function answerConversation(deps: ChatOrderAgentDeps, config: InboundPilotConfig, orgId: string, session: SessionRow)
  : Promise<{ result: ChatOrderTurn; session: Partial<Pick<SessionRow, "orderSeq" | "orderStartedAt" | "handledAt">>; note?: Record<string, unknown> }> {
  const db = deps.db
  /** What the journal says of the turn besides its status: never a message, a name or a number. */
  const note: Record<string, unknown> = {}
  const done = (status: ChatOrderTurn["status"], next: Partial<Pick<SessionRow, "orderSeq" | "orderStartedAt" | "handledAt">> = {}) =>
    ({ result: { conversationId: session.conversationId, status }, session: next, note })
  const conversation = await runWithTenant(orgId, () => db.socialConversation.findFirst({
    where: { id: session.conversationId, organizationId: orgId, deletedAt: null },
    select: { id: true, externalId: true, contactId: true, assignedTo: true, autoReplyOffAt: true },
  }))
  const messages = (await runWithTenant(orgId, () => db.channelMessage.findMany({
    where: { organizationId: orgId, conversationId: session.conversationId },
    orderBy: { createdAt: "desc" }, take: 60,
    select: { id: true, direction: true, body: true, createdAt: true, metadata: true, messageType: true, leadId: true, mediaUrl: true },
  }))).reverse()
  const inbound = messages.filter((message) => message.direction === "inbound")
  const newest = inbound.at(-1)
  if (!conversation || !newest) return done("nothing_new")
  const handled = { handledAt: newest.createdAt }
  // What the agent has not answered: after its last turn, or — on the first — from the first message handed to
  // it. Older messages of the chat (a booking, a manager's answer days ago) are not its to answer, and an old
  // answer among them is no «person already answered» (owner's first trial, 2026-11-29: silence).
  const handedFrom = session.handledAt ?? session.orderStartedAt ?? newest.createdAt
  const fresh = inbound.filter((message) => session.handledAt ? message.createdAt > handedFrom : message.createdAt >= handedFrom)
  if (!fresh.length) return done("nothing_new", handled)
  // A person has the conversation: they took it, switched its automatic replies off, or answered after the pharmacy wrote.
  const answeredByPerson = messages.some((message) => message.direction === "outbound" && !fromAgent(message)
    && message.createdAt > fresh[0].createdAt)
  if (conversation.assignedTo || conversation.autoReplyOffAt || answeredByPerson) {
    note.person = conversation.assignedTo ? "assigned" : conversation.autoReplyOffAt ? "ai_off" : "answered"
    return done("person", handled)
  }
  const phone = senderPhone(conversation.externalId)
  if (!phone) return done("silent", handled)

  // Which order these messages belong to: the current one, unless a person has it or it settled.
  let orderSeq = session.orderSeq, orderStartedAt = session.orderStartedAt
  const orderOf = (seq: number) => runWithTenant(orgId, () => db.pharmacyPhoneOrder.findUnique({
    where: { organizationId_providerCallId: { organizationId: orgId, providerCallId: chatOrderKey(conversation.id, seq) } },
    select: ORDER_SELECT,
  }))
  let order = await orderOf(orderSeq)
  const closed = order && (order.status !== "pending_review" || order.erpState !== null || order.revision !== order.stationRevision
    || (order.finishedOnCallAt && fresh[0].createdAt.getTime() - order.updatedAt.getTime() > CHAT_ORDER_SETTLED_MS))
  if (closed) {
    orderSeq += 1
    orderStartedAt = fresh[0].createdAt
    order = null
  } else if (!order && !orderStartedAt) orderStartedAt = fresh[0].createdAt
  // A call's order whose list the pharmacy got in this chat (review.ts): what it writes now is about that
  // list — unless an order written here is open and began after that call.
  const called = await runWithTenant(orgId, () => db.pharmacyPhoneOrder.findFirst({
    where: reviewOrderWhere(orgId, conversation.id, (deps.now ?? Date.now)()), orderBy: { callStartedAt: "desc" }, select: ORDER_SELECT }))
  const review = called && (!order || called.callStartedAt > order.createdAt) ? called : null
  if (review) {
    // The pharmacy read what the call confirmed (manager-notice.ts confirmedOnCall): the second reader's guesses are not its list.
    order = { ...review, lines: review.lines.filter((line) => !line.spokenText.endsWith(TRANSCRIPT_LINE_MARK)) }
    note.review = true
  }
  // The chat's own order count is not this order's: a call's order leaves it where it was.
  const next = review ? handled : { orderSeq, orderStartedAt, ...handled }
  const chat: ChatOrderCall = review
    ? { providerCallId: review.providerCallId, fromNumber: phone, startedAt: review.callStartedAt.toISOString(), conversationId: conversation.id, review: true }
    : { providerCallId: chatOrderKey(conversation.id, orderSeq), fromNumber: phone,
        startedAt: (orderStartedAt ?? fresh[0].createdAt).toISOString(), conversationId: conversation.id }

  const model = await deps.model(orgId)
  if (!model) return done("no_model", next)
  const catalog = await deps.host.loadCatalog(config)
  const orderCatalog = phoneOrderCatalog(catalog)
  const learned = deps.host.learnedNames?.(config) ?? null
  const assortment = deps.host.chatAssortment?.(config, chat) ?? null

  // The order's lines as the model sees them: o1, o2 … with their 1C products.
  const codes = new Map<string, string>()
  /** The call's own words of each line the pharmacy is checking: a line it leaves as it is keeps them. */
  const heard = new Map<string, { spokenText: string; quantity: number; unit: string }>()
  const contextLines: ContextLine[] = (order?.lines ?? []).map((line, index) => {
    const code = `o${index + 1}`
    if (line.externalId) codes.set(code, line.externalId)
    if (review) heard.set(code, line)
    return { code, name: line.productName ?? line.spokenText, quantity: line.quantity, unit: line.unit,
      price: line.unitPrice ? `${line.unitPrice.toFixed(2)} AZN` : null }
  })
  const pharmacy = await pharmacyContext(deps.host, config, phone, order)
  const company = await deps.company?.(orgId).catch(() => "") ?? ""
  const system = `${chatOrderRules(company)}${review ? `\n${CHAT_REVIEW_RULES}` : ""}\n\n${chatOrderContext({ pharmacy,
    order: order ? { number: phoneOrderLabel(order.number), finished: Boolean(order.finishedOnCallAt), lines: contextLines, review: Boolean(review) } : null,
    today: new Date((deps.now ?? Date.now)()).toISOString().slice(0, 10) })}`

  // A call's order: the chat since that call — the list the pharmacy got, and what it answered.
  const since = review ? review.callStartedAt : orderStartedAt ?? fresh[0].createdAt
  const history = messages.filter((message) => message.createdAt >= since).slice(-MAX_HISTORY)
  // The pharmacy's newest photos, as pictures: a list on paper is read like a written one.
  const photos = new Map<string, ChatOrderPhoto>()
  for (const message of history.filter((row) => row.direction === "inbound" && row.messageType === "image").slice(-CHAT_ORDER_PHOTOS)) {
    const photo = deps.photo ? await deps.photo(orgId, message.mediaUrl ?? null).catch(() => null) : null
    if (photo) photos.set(message.id, photo)
  }
  if (history.some((row) => row.direction === "inbound" && row.messageType === "image")) note.photos = photos.size
  // What is being answered goes last. A message that came while the last answer was being written is stored before
  // that answer, and a chat ending in the agent's own words is refused by the model («Requests ending with a model
  // turn», TS-1024, 2026-12-21: «Grindeks» was never read and the pharmacy got «hazırda cavab verə bilmirəm»).
  const unanswered = new Set(fresh.map((message) => message.id))
  const contents = chatContents([...history.filter((message) => !unanswered.has(message.id)),
    ...history.filter((message) => unanswered.has(message.id))], photos)
  let searched = 0, saved: PhoneOrderSaveResult | null = null, finalSaved = false, changed = false, managerHasIt = false
  const tools = {
    search_products: (args: Record<string, unknown>) => {
      const query = typeof args.query === "string" ? args.query.trim().slice(0, 120) : ""
      if (!query) return { status: "not_found", candidates: [] }
      const found = catalog.search({ text: query }, { typed: true, ...(assortment ? { assortment } : {}) })
      const known = learned?.productFor(query)
      const first = known ? catalog.search({ externalId: known }).candidates : []
      const seen = new Set<string>(), items = [...first, ...found.candidates, ...(("preferredExtra" in found ? found.preferredExtra : undefined) ?? [])]
        .filter((item) => !seen.has(item.externalId) && seen.add(item.externalId)).slice(0, CANDIDATES)
      return { status: items.length ? "found" : "not_found", candidates: items.map((item) => {
        const code = `p${++searched}`
        codes.set(code, item.externalId)
        const price = listPrice(item, catalog.observedAt), stock = catalogStock(item), promotion = activePromotion(item, (deps.now ?? Date.now)())
        const expiry = catalogExpiry(item)
        return { code, name: shownProductName(item), ...(price ? { price: `${price.amount} AZN per ${price.per}` } : {}),
          ...(stock ? { stock: stock.quantity === 0 ? "none" : `${stock.quantity}${"orMore" in stock ? "+" : ""} ${stock.per}` } : {}),
          ...(promotion ? { promotion: `buy ${promotion.buy}, get ${promotion.get} free` } : {}),
          ...(expiry ? { expiry } : {}) }
      }) }
    },
    save_order: async (args: Record<string, unknown>) => {
      const parsedArgs = saveArgsSchema.safeParse(args)
      if (!parsedArgs.success || !deps.host.saveChatOrder) return { status: "invalid", note: "1 to 30 lines, each with text, quantity 1..100000 and unit" }
      const lines: PhoneOrderLineInput[] = parsedArgs.data.lines.map((line) => {
        const externalId = line.code ? codes.get(line.code.trim()) : undefined
        const unit = line.unit.trim().slice(0, 24) || "qutu"
        // A line of the call the pharmacy left as it was keeps the call's words; a corrected one carries the correction's.
        const kept = line.code ? heard.get(line.code.trim()) : undefined
        const spoken = kept && kept.quantity === line.quantity && kept.unit === unit.toLowerCase() ? kept.spokenText : line.text.trim().slice(0, 160) || "—"
        return { ...(externalId ? { externalId } : {}), quantity: line.quantity, unit, spoken }
      })
      const result = await deps.host.saveChatOrder(config, chat, orderCatalog, lines, parsedArgs.data.pharmacy?.trim() || order?.pharmacyName || undefined,
        parsedArgs.data.final)
      if (!result) return { status: "unavailable" }
      if (result.status === "already_reviewed") {
        managerHasIt = true
        return { status: "already_reviewed", note: "A manager already has this order: say a manager will contact them about changes." }
      }
      saved = result
      // A call's order was finished on the call: every answer to its list is final.
      finalSaved ||= parsedArgs.data.final || Boolean(review)
      changed ||= result.changed
      return { status: "saved", number: phoneOrderLabel(result.number), total: `${result.total} ${result.currency}`,
        ...(result.notFound.length ? { notFound: result.notFound } : {}), ...(result.unpriced.length ? { noPrice: result.unpriced } : {}),
        ...(review ? { note: "The system sends the updated list under your answer: do not write it yourself." } : {}) }
    },
    cancel_order: async () => {
      if (!deps.host.cancelChatOrder) return { status: "unavailable" }
      return { status: await deps.host.cancelChatOrder(config, chat) }
    },
  } satisfies Record<string, (args: Record<string, unknown>) => unknown>

  let text = ""
  for (let round = 0; round < MAX_ROUNDS; round++) {
    note.rounds = round + 1
    // The chat stays this turn's while the model is slow: a lease that ran out mid-turn let a second run answer too.
    await runWithTenant(orgId, () => db.pharmacyChatSession.updateMany({ where: { id: session.id, organizationId: orgId },
      data: { leaseUntil: new Date((deps.now ?? Date.now)() + LEASE_MS) } }))
    const parts = await model({ system, contents, tools: CHAT_ORDER_TOOLS })
    if (!parts) break
    contents.push({ role: "model", parts })
    const calls = parts.filter((part): part is GeminiPart & { functionCall: NonNullable<GeminiPart["functionCall"]> } => Boolean(part.functionCall))
    if (!calls.length) { text = replyText(parts); break }
    const responses: GeminiPart[] = []
    for (const call of calls) {
      const tool = tools[call.functionCall.name as keyof typeof tools]
      const response = tool ? await tool(call.functionCall.args ?? {}) : { status: "unknown_tool" }
      responses.push({ functionResponse: { name: call.functionCall.name, response: response as Record<string, unknown> } })
    }
    contents.push({ role: "user", parts: responses })
  }

  // The pharmacy confirmed (or changed a confirmed order): the managers hear of it as at the end of a call.
  const kept = saved as PhoneOrderSaveResult | null
  note.saved = kept?.status === "saved"
  note.final = finalSaved
  if (finalSaved && kept?.status === "saved") {
    await deps.announce(orgId, chat.providerCallId).catch((error: unknown) =>
      console.warn("[whatsapp-orders] notice failed", error instanceof Error ? error.name : typeof error))
  }
  const send = (body: string) => deps.reply({ organizationId: orgId, conversationId: conversation.id, channelConfigId: session.channelConfigId,
    to: conversation.externalId, body: body.slice(0, MAX_REPLY_CHARS), contactId: conversation.contactId,
    leadId: [...inbound].reverse().find((message) => message.leadId)?.leadId ?? null })
  const russian = /[а-яё]/iu.test(fresh.at(-1)?.body ?? "")
  // The pharmacy answered the list of a call's order. The order remembers it (the card says the pharmacy read
  // its list, and whether it changed it), a manager who already holds the order is called, and a changed
  // list goes back to the pharmacy written by code — the order's own names, prices and total.
  if (review && managerHasIt) await deps.needsPerson?.(orgId, conversation.id).catch(() => undefined)
  if (review && kept?.status === "saved") {
    note.changed = changed
    await recordPharmacyReview(db, orgId, review.id, changed, new Date((deps.now ?? Date.now)())).catch(() => undefined)
    const language = russian ? "ru" : "az"
    if (!text) text = REVIEW_TEXT[changed ? "changed" : "unchanged"][language]
    const now = changed && !text.includes(MANAGER_MARK) ? await runWithTenant(orgId, () => db.pharmacyPhoneOrder.findFirst({
      where: { id: review.id, organizationId: orgId }, select: ORDER_SELECT })) : null
    if (now) text = correctedOrderText(text, phoneOrderLabel(now.number), now, language)
  }
  // The order is confirmed and saved, the managers have it, and the model's own last words did not come:
  // the pharmacy still hears its number.
  if (!text && finalSaved && kept?.status === "saved") text = acceptedText(phoneOrderLabel(kept.number), russian)
  if (!text) {
    // No silence (owner's trial, 2026-11-29): the model gave nothing — the team is called and the pharmacy is
    // told a person will answer. Said once: a chat whose last words are these is not told again.
    note.model = "no_answer"
    // The first time it is only tried again: the message stays unanswered (no handledAt), what the turn did to the
    // order stays with the order, and nobody is told or called yet.
    if (session.lastTurn?.status !== "retrying") {
      return done("retrying", review ? {} : { orderSeq, orderStartedAt })
    }
    await deps.needsPerson?.(orgId, conversation.id).catch(() => undefined)
    const sorry = NO_ANSWER_TEXT[russian ? "ru" : "az"]
    const lastOut = [...messages].reverse().find((message) => message.direction === "outbound")
    const told = lastOut && Object.values(NO_ANSWER_TEXT).includes(lastOut.body as typeof sorry)
    if (!told) await send(sorry).catch(() => false)
    return done("no_answer", next)
  }
  if (text.includes(MANAGER_MARK)) {
    await deps.needsPerson?.(orgId, conversation.id).catch(() => undefined)
    return done("manager", next)
  }
  const sent = await send(text)
  return done(sent ? "answered" : "send_failed", next)
}

/** What a turn reads of an order: where it stands, and its lines as the model and the pharmacy see them. */
const ORDER_SELECT = { id: true, number: true, status: true, erpState: true, revision: true, stationRevision: true, finishedOnCallAt: true,
  createdAt: true, updatedAt: true, callStartedAt: true, providerCallId: true, pharmacyName: true, pharmacyIdentification: true, totalAmount: true,
  lines: { orderBy: { position: "asc" }, select: { status: true, externalId: true, productName: true, spokenText: true, quantity: true, unit: true,
    unitPrice: true, lineTotal: true } } } satisfies Prisma.PharmacyPhoneOrderSelect

const saveArgsSchema = z.object({
  lines: z.array(z.object({ code: z.string().max(12).optional(), text: z.string().max(400), quantity: z.number().int().min(1).max(100_000),
    unit: z.string().max(40) })).min(1).max(30),
  final: z.boolean(),
  pharmacy: z.string().max(160).optional(),
})

/** What the context tells the model about the pharmacy: the order's, the number's, or that it must ask. */
async function pharmacyContext(host: ChatOrderHost, config: InboundPilotConfig, phone: string,
  order: { pharmacyName: string | null; pharmacyIdentification: string } | null) {
  if (order?.pharmacyName && order.pharmacyIdentification !== "unidentified") return `${order.pharmacyName} (already on the order).`
  const candidates = await host.findPharmacies(config, phone).catch(() => [] as PharmacyCandidate[])
  const named = (candidate: PharmacyCandidate) => `${candidate.name}${candidate.address ? `, ${candidate.address}` : ""}`
  if (candidates.length === 1) return `${named(candidates[0])} (by the sender's number).`
  if (candidates.length > 1) {
    return `the sender's number belongs to several pharmacies: ${candidates.slice(0, 4).map(named).join("; ")}. Ask which one and pass it as pharmacy.`
  }
  return "unknown: the number is not in 1C's list. Ask which pharmacy writes (its name, or number and district) and pass it as pharmacy."
}

/** What the webhook stores as the text of a picture sent with no words (lib/whatsapp-message-text.ts). */
const PHOTO_PLACEHOLDER = "[Изображение]"

/**
 * The chat as the model's turns: the pharmacy's messages as user, the agent's own answers as model, a person's as
 * noted user text. A pharmacy's photo is marked «[photo]» with the picture after it, or «[photo, not available]»
 * when it cannot be shown (too large, not a picture the model reads, older than the newest few).
 */
function chatContents(messages: Array<MessageRow & { leadId?: string | null }>, photos: ReadonlyMap<string, ChatOrderPhoto> = new Map()): GeminiContent[] {
  const contents: GeminiContent[] = []
  for (const message of messages) {
    const body = message.body.trim()
    if (!body) continue
    const role = message.direction === "inbound" ? "user" as const : fromAgent(message) ? "model" as const : "user" as const
    const time = message.createdAt.toISOString().slice(11, 16)
    const picture = message.direction === "inbound" && message.messageType === "image"
    const photo = picture ? photos.get(message.id) : undefined
    // The words sent with the picture, if any: the placeholder is the webhook's, not the pharmacy's.
    const caption = picture && body !== PHOTO_PLACEHOLDER ? ` ${body}` : ""
    const text = picture ? `[${time}] ${photo ? "[photo]" : "[photo, not available]"}${caption}`
      : message.direction === "inbound" ? `[${time}] ${body}` : role === "model" ? body : `[${time}, the company's staff wrote] ${body}`
    const parts: GeminiPart[] = photo ? [{ text }, { inlineData: photo }] : [{ text }]
    const last = contents.at(-1)
    if (last && last.role === role) last.parts.push(...parts)
    else contents.push({ role, parts })
  }
  // The model answers the pharmacy: a chat ending in its own message has nothing new for it.
  if (contents.length && contents[0].role === "model") contents.shift()
  return contents
}
