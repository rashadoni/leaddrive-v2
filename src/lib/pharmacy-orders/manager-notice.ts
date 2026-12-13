import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { decryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { phoneOrderPdf, type OrderPdfInput } from "@/lib/pharmacy-orders/order-pdf"
import { orderLineText, orderListOneLine, orderReceiptText, type OrderTextLine } from "@/lib/pharmacy-orders/order-text"
import { readableProductName } from "@/lib/pharmacy-orders/product-label"
import { PHONE_ORDERS_TABLE, phoneOrderLabel } from "@/lib/voice-agent/pharmacy/phone-orders"
import { TRANSCRIPT_LINE_MARK } from "@/lib/voice-agent/pharmacy/zeytun-transcript-recovery"
import { resolveWhatsAppConfig, type WhatsAppConfig } from "@/lib/whatsapp"

/**
 * The manager's WhatsApp message about a new phone order. Owner, 2026-10-24
 * mockup («Вид подходит, делай карточку заказа и сообщение менеджеру») and
 * 2026-10-26 («от любого, мне главное показать клиенту»): sent from the
 * organization's own WhatsApp channel to the numbers it sets on its phone
 * orders page. Writing first needs a template Meta approved
 * (`phone_order_new`, Azerbaijani, utility: order, pharmacy, total, a button
 * to the order's card). One message per order; the order card shows how it went.
 */

export const PHONE_ORDER_NOTICE_TEMPLATE = "phone_order_new"
/**
 * Owner, 2026-11-03 («Слать с пометкой»): the call broke off before the
 * pharmacy confirmed the order. The managers still hear of it, to call back,
 * with this after the order number — the template itself is Meta's to approve.
 */
export const UNFINISHED_ORDER_MARK = "zəng yarımçıq qaldı, sifariş təsdiqlənməyib"
const GRAPH_API_BASE = "https://graph.facebook.com/v21.0"
const SEND_TIMEOUT_MS = 8_000
const MAX_RECIPIENTS = 5

const e164 = z.string().regex(/^\+[1-9]\d{7,14}$/u)
export const managerNoticeSettingsSchema = z.strictObject({ phones: z.array(e164).max(MAX_RECIPIENTS) })
export type ManagerNoticeSettings = z.infer<typeof managerNoticeSettingsSchema>

/** A number as a person types it: spaces, brackets, a leading 00 or 0 for Azerbaijan. */
export function normalizeNoticePhone(raw: string): string | null {
  const compact = raw.trim().replace(/[\s().-]/gu, "")
  const candidate = compact.startsWith("00") ? `+${compact.slice(2)}`
    : /^0\d{9}$/u.test(compact) ? `+994${compact.slice(1)}`
    : /^994\d{9}$/u.test(compact) ? `+${compact}` : compact
  return e164.safeParse(candidate).success ? candidate : null
}

/** The organization's recipients, from `settings.pharmacyPhoneOrders.managerWhatsApp`. */
export function readManagerNoticeSettings(settings: unknown): ManagerNoticeSettings {
  const raw = (settings as { pharmacyPhoneOrders?: { managerWhatsApp?: unknown } } | null)?.pharmacyPhoneOrders?.managerWhatsApp
  const parsed = managerNoticeSettingsSchema.safeParse({ phones: Array.isArray(raw) ? raw : [] })
  return parsed.success ? parsed.data : { phones: [] }
}

/* ─── Which of the organization's numbers these messages go out from ── */

/**
 * Every phone-order message — the managers' notice, and the two the pharmacy itself gets — used to
 * resolve its sender as `resolveWhatsAppConfig(orgId)` with no channel named, and that is a bare
 * `findFirst` with no ordering over the organization's live WhatsApp channels. With one channel it is
 * that number. With two it is whichever row Postgres happens to return first, so connecting a second
 * number could move the pharmacy's receipt and its confirmation to it — a sender the pharmacy does
 * not know, in a WABA where none of these templates is approved, so the message fails instead of
 * arriving. Same shape as the demo's number (lib/demo-center/whatsapp-number); found 2026-11-10,
 * before the owner connected another number to test with.
 *
 * So the sender is the organization's OLDEST live channel — the one that has been sending all along.
 * With a single channel this is exactly the previous behaviour. Replacing the number still works: a
 * disconnected row is not live, so it drops out of the choice.
 */
export function pickPhoneOrderSenderRow<T extends { id: string; createdAt: Date }>(rows: readonly T[]): T | null {
  // `createdAt` alone is not an order — two rows can carry one timestamp, and the pick would be a
  // coin toss again. The id breaks the tie, so every call answers the same.
  const sorted = [...rows].sort((a, b) =>
    a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return sorted[0] ?? null
}

/** The sender for this organization's phone-order messages. Null is "not connected", as before. */
export async function phoneOrderSender(
  orgId: string,
  db: Pick<PrismaClient, "channelConfig"> = prisma,
): Promise<WhatsAppConfig | null> {
  const rows = await db.channelConfig.findMany({
    where: { organizationId: orgId, channelType: "whatsapp", isActive: true },
    select: { id: true, createdAt: true },
  })
  const row = pickPhoneOrderSenderRow(rows)
  if (!row) return null
  if (rows.length > 1) {
    // Worth a line: the choice is now ours rather than the planner's, and this says which it was.
    console.log(`[phone-orders] org ${orgId} has ${rows.length} live WhatsApp channels — sending as the oldest (${row.id})`)
  }
  // The credential columns, their legacy aliases and Meta's reonboarding pause stay in one reader.
  return resolveWhatsAppConfig(orgId, { channelConfigId: row.id })
}

export type ManagerNotice =
  | { status: "sent"; at: string; sent: number; messageIds: string[] }
  | { status: "failed"; at: string; error: string; sent: number }
  | { status: "not_connected" | "no_recipient"; at: string }

type Fetch = typeof fetch

/** One template message to one number; Meta's error code, never its text (it can quote the number). */
async function sendTemplate(sender: WhatsAppConfig, to: string,
  template: { name: string; body: string[]; urlSuffix?: string; document?: { id: string; filename: string } },
  doFetch: Fetch): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> {
  let response: Response
  try {
    response = await doFetch(`${GRAPH_API_BASE}/${sender.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sender.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", to: to.replace(/\D/gu, ""), type: "template",
        template: {
          name: template.name,
          language: { code: "az" },
          components: [
            ...(template.document ? [{ type: "header", parameters: [{ type: "document", document: template.document }] }] : []),
            { type: "body", parameters: template.body.map(text => ({ type: "text", text })) },
            ...(template.urlSuffix ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: template.urlSuffix }] }] : []),
          ],
        },
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network" }
  }
  const body = await response.json().catch(() => null) as { messages?: Array<{ id?: string }>; error?: { code?: number } } | null
  if (response.ok) return { ok: true, id: body?.messages?.[0]?.id ?? null }
  return { ok: false, error: body?.error?.code ? `meta_${body.error.code}` : `http_${response.status}` }
}

/* ─── The order document: only as a utility message ────────────────── */

/**
 * Owner, 2026-10-29: the pharmacy gets its order as a PDF like Zeytun's 1C
 * printout («делай, если точно уверен, что это не будет маркетинговое и не
 * по цене маркетинговых»). Meta decides a template's category and may change
 * it; the PDF template is used only while Meta reports it APPROVED and
 * UTILITY at send time, and otherwise the plain utility template goes out
 * as before. A PDF that cannot be built or uploaded falls back the same way.
 */
export const PDF_TEMPLATES = { received: "phone_order_received_pdf", confirmed: "phone_order_confirmed_pdf" } as const
const TEMPLATE_CHECK_MS = 10 * 60_000
/** Meta's word on one of our templates: usable as a utility message, there but not that, or not there at all. */
type TemplateState = "utility" | "other" | "missing"
const templateChecks = new Map<string, { at: number; state: TemplateState }>()

/** The Azerbaijani template of this name in the sender's account, as Meta holds it now; null — Meta could not be asked. */
async function templateState(sender: WhatsAppConfig, name: string, doFetch: Fetch, now = Date.now()): Promise<TemplateState | null> {
  if (!sender.businessAccountId) return null
  const key = `${sender.businessAccountId}:${name}`
  const cached = templateChecks.get(key)
  if (cached && now - cached.at < TEMPLATE_CHECK_MS) return cached.state
  try {
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.businessAccountId}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,category,language&limit=20`,
      { headers: { Authorization: `Bearer ${sender.accessToken}` }, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) })
    const body = await response.json().catch(() => null) as { data?: Array<{ name?: string; status?: string; category?: string; language?: string }> } | null
    // A failed look is not remembered: the next message asks again.
    if (!response.ok || !body?.data) return null
    const own = body.data.filter(t => t.name === name && t.language === "az")
    const state: TemplateState = own.some(t => t.status === "APPROVED" && t.category === "UTILITY") ? "utility" : own.length ? "other" : "missing"
    templateChecks.set(key, { at: now, state })
    return state
  } catch { return null }
}

export async function templateIsUtility(sender: WhatsAppConfig, name: string, doFetch: Fetch, now = Date.now()): Promise<boolean> {
  return (await templateState(sender, name, doFetch, now)) === "utility"
}

async function uploadPdf(sender: WhatsAppConfig, bytes: Uint8Array<ArrayBuffer>, filename: string, doFetch: Fetch): Promise<string | null> {
  try {
    const form = new FormData()
    form.append("messaging_product", "whatsapp")
    form.append("type", "application/pdf")
    // The upload's own name stays ASCII (multipart headers); the pharmacy sees the message's filename.
    form.append("file", new Blob([bytes], { type: "application/pdf" }), filename.normalize("NFKD").replace(/[^\x20-\x7e]/gu, "").replace(/\s+/gu, "-"))
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.phoneNumberId}/media`, { method: "POST",
      headers: { Authorization: `Bearer ${sender.accessToken}` }, body: form, signal: AbortSignal.timeout(20_000) })
    const body = await response.json().catch(() => null) as { id?: string } | null
    return response.ok && typeof body?.id === "string" ? body.id : null
  } catch { return null }
}

type DocumentLine = { status: string; productName: string | null; sourceName: string | null; spokenText: string; quantity: number; unit: string
  unitPrice: Prisma.Decimal | null; lineTotal: Prisma.Decimal | null }

/** The order document as the pharmacy reads it: 1C's own name when the line is found, the caller's words when not. */
export function orderDocument(order: { number: number; callStartedAt: Date; totalAmount: Prisma.Decimal; pharmacyName: string | null
  company: { name: string } | null; lines: DocumentLine[] }, status: OrderPdfInput["status"]): OrderPdfInput {
  return { company: "ZEYTUN PHARMACEUTICALS", label: phoneOrderLabel(order.number), takenAt: order.callStartedAt,
    pharmacy: order.company?.name ?? order.pharmacyName, status, total: order.totalAmount.toFixed(2),
    lines: order.lines.map(line => {
      const found = line.status === "resolved"
      const name = found ? (line.sourceName ?? (line.productName ? readableProductName(line.productName) : line.spokenText)) : line.spokenText
      return { name, found, quantity: line.quantity, unit: line.unit,
        price: line.unitPrice ? line.unitPrice.toFixed(2) : null, total: line.lineTotal ? line.lineTotal.toFixed(2) : null }
    }) }
}

const DOCUMENT_SELECT = { number: true, status: true, callStartedAt: true, confirmedAt: true, rejectedAt: true, totalAmount: true,
  pharmacyName: true, company: { select: { name: true } },
  lines: { orderBy: { position: "asc" }, select: { status: true, productName: true, sourceName: true, spokenText: true, quantity: true,
    unit: true, unitPrice: true, lineTotal: true } } } satisfies Prisma.PharmacyPhoneOrderSelect

/**
 * The same file the pharmacy gets, for the manager to download from the
 * order's card (owner, 2026-10-30: to forward it by hand, say when the
 * pharmacy called from a landline). The status line follows the order now.
 */
export async function phoneOrderPdfFile(db: PrismaClient, orgId: string, orderId: string): Promise<{ filename: string; bytes: Uint8Array<ArrayBuffer> } | null> {
  const order = await runWithTenant(orgId, () => db.pharmacyPhoneOrder.findFirst({ where: { id: orderId, organizationId: orgId }, select: DOCUMENT_SELECT }))
  if (!order) return null
  const status: OrderPdfInput["status"] = order.status === "confirmed" ? { kind: "confirmed", at: order.confirmedAt ?? order.callStartedAt }
    : order.status === "rejected" ? { kind: "rejected", at: order.rejectedAt ?? order.callStartedAt } : { kind: "received" }
  const document = orderDocument(order, status)
  return { filename: `Sifariş ${document.label}.pdf`, bytes: phoneOrderPdf(document) }
}

/**
 * The PDF template when Meta still holds it for utility and the file uploads.
 * Otherwise why not, kept on the order next to the plain message that went
 * instead: a PDF that never goes must show on the card, not only in a log.
 */
async function sendOrderDocument(sender: WhatsAppConfig, phone: string, template: string, document: OrderPdfInput, doFetch: Fetch)
  : Promise<{ ok: true; id: string | null } | { ok: false; pdfSkipped: string }> {
  if (!(await templateIsUtility(sender, template, doFetch))) return { ok: false, pdfSkipped: "not_utility" }
  const filename = `Sifariş ${document.label}.pdf`
  let bytes: Uint8Array<ArrayBuffer>
  try { bytes = phoneOrderPdf(document) } catch { return { ok: false, pdfSkipped: "build_failed" } }
  const media = await uploadPdf(sender, bytes, filename, doFetch)
  if (!media) return { ok: false, pdfSkipped: "upload_failed" }
  const result = await sendTemplate(sender, phone, { name: template, body: [document.label, document.total],
    document: { id: media, filename } }, doFetch)
  return result.ok ? result : { ok: false, pdfSkipped: result.error }
}

function logPdfSkipped(orderId: string, template: string, reason: string) {
  if (reason !== "not_utility") console.warn(`[phone-order] pdf not sent ${JSON.stringify({ orderId, template, reason })}`)
}

/**
 * Tell the organization's managers about a new phone order, once. The order
 * is claimed for the notice first (its managerNotice is still empty), so two
 * saves of one call never send twice; a failure is recorded, not retried.
 */
export async function notifyManagersOfPhoneOrder(db: PrismaClient, orgId: string, orderId: string,
  deps: { fetch?: Fetch; now?: () => Date; sender?: (orgId: string) => Promise<WhatsAppConfig | null> } = {},
  options: { unfinished?: boolean } = {}): Promise<ManagerNotice | null> {
  const now = deps.now ?? (() => new Date())
  return runWithTenant(orgId, async () => {
    const claimed = await db.pharmacyPhoneOrder.updateMany({
      where: { id: orderId, organizationId: orgId, managerNotice: { equals: Prisma.DbNull } },
      data: { managerNotice: { status: "sending", at: now().toISOString() } },
    })
    if (claimed.count !== 1) return null
    const [order, org] = await Promise.all([
      db.pharmacyPhoneOrder.findFirst({ where: { id: orderId, organizationId: orgId },
        select: { number: true, pharmacyName: true, totalAmount: true, company: { select: { name: true } } } }),
      db.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    ])
    const record = async (notice: ManagerNotice) => {
      await db.pharmacyPhoneOrder.updateMany({ where: { id: orderId, organizationId: orgId }, data: { managerNotice: notice } })
      return notice
    }
    const at = () => now().toISOString()
    if (!order) return null
    const { phones } = readManagerNoticeSettings(org?.settings)
    if (!phones.length) return record({ status: "no_recipient", at: at() })
    const sender = await (deps.sender ?? ((id: string) => phoneOrderSender(id, db)))(orgId)
    if (!sender) return record({ status: "not_connected", at: at() })
    const label = phoneOrderLabel(order.number)
    const values = { label: options.unfinished ? `${label} (${UNFINISHED_ORDER_MARK})` : label, pharmacy: order.company?.name ?? order.pharmacyName ?? "—",
      total: order.totalAmount.toFixed(2), orderId }
    const ids: string[] = []
    let sent = 0, error: string | null = null
    for (const phone of phones) {
      const result = await sendTemplate(sender, phone, { name: process.env.PHONE_ORDER_NOTICE_TEMPLATE?.trim() || PHONE_ORDER_NOTICE_TEMPLATE,
        body: [values.label, values.pharmacy, values.total], urlSuffix: values.orderId }, deps.fetch ?? fetch)
      if (result.ok) { sent++; if (result.id) ids.push(result.id) } else error ??= result.error
    }
    // Any number that did not get it makes the notice failed: the manager may not know.
    return record(error ? { status: "failed", at: at(), error, sent } : { status: "sent", at: at(), sent, messageIds: ids })
  })
}

/**
 * The call is over: tell the managers about the order it left, if any, and
 * send the pharmacy its list. The agent saves the list after every line
 * (owner, 2026-10-27: a long order must not be lost), so both wait for the end
 * of the call instead of its first line. The order is the call's own: same
 * organization, same call id. Each message claims its own column, so a
 * repeated end of call sends neither twice.
 */
export async function announceCallOrder(db: PrismaClient, orgId: string, providerCallId: string,
  deps: Parameters<typeof notifyManagersOfPhoneOrder>[3] = {}): Promise<{ manager: ManagerNotice | null; pharmacy: PharmacyReceipt | null } | null> {
  const order = await runWithTenant(orgId, () => db.pharmacyPhoneOrder.findFirst({
    where: { organizationId: orgId, providerCallId }, select: { id: true, status: true, finishedOnCallAt: true, source: true } }))
  // An order the pharmacy cancelled on the call (owner's call 2026-10-31) is
  // nobody's to process: neither the managers nor the pharmacy hear of it.
  if (!order || order.status !== "pending_review") return null
  // Owner's call 2026-11-03: he hung up mid-order and got "your order is
  // received". The pharmacy hears of an order only once it finished it on the
  // call; a call that broke off leaves the list to the managers alone, marked
  // as not confirmed («Слать с пометкой»).
  const manager = await notifyManagersOfPhoneOrder(db, orgId, order.id, deps, { unfinished: !order.finishedOnCallAt })
  // An order written in WhatsApp already has its list in the chat (whatsapp-orders/agent.ts): no receipt on top.
  const pharmacy = order.finishedOnCallAt && order.source !== "whatsapp" ? await sendPharmacyReceipt(db, orgId, order.id, deps) : null
  return { manager, pharmacy }
}

/* ─── The pharmacy gets its list when the call is over ─────────────── */

/**
 * Owner, 2026-10-27 («Да, подавай шаблон с составом заказа по этому тексту»):
 * the order number, every line on one line (a template parameter cannot hold
 * a line break) and the total, to the number that called.
 */
export const PHARMACY_RECEIPT_TEMPLATE = "phone_order_received"
/**
 * Owner, 2026-12-13: the pharmacy reads its order as text and writes back what to correct. The same three
 * values as the receipt's, and words that ask for the correction. Ours to submit to the sender's account
 * (below) and Meta's to approve; until it is approved as a utility message the older receipt goes.
 */
export const PHARMACY_REVIEW_TEMPLATE = "phone_order_review"
const REVIEW_TEMPLATE_BODY = "Sifarişiniz {{1}} qeydə alındı: {{2}}. Cəmi: {{3}} AZN. Düzəliş lazımdırsa, bu mesaja cavab yazın və ya səsli mesaj göndərin."
const REVIEW_TEMPLATE_SAMPLE = ["TS-1012", "Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN; No-şpa 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN", "165.00"]
/**
 * Owner, 2026-12-13 (TS-1017: eight products in one run of text): «делай как список нумеруя». A template's
 * value holds no line break, so the rows are the template's own: one template per number of lines, the
 * order's lines its values. All of them are submitted together the first time one is missing; until Meta
 * approves the one an order needs, its lines go numbered on one line.
 */
export const PHARMACY_LIST_TEMPLATE_LINES = 12
export const pharmacyListTemplate = (lines: number) => `phone_order_list_${lines}`
/** What a list template holds: the number, a row per line, the total, how to correct it. */
export function listTemplateBody(lines: number) {
  const rows = Array.from({ length: lines }, (_, index) => `${index + 1}. {{${index + 2}}}`)
  return [`Salam! {{1}} nömrəli sifarişiniz qeydə alındı:`, "", ...rows, "", `Sifarişin ümumi məbləği: {{${lines + 2}}} AZN.`, "",
    "Düzəliş lazımdırsa, bu mesaja cavab yazın və ya səsli mesaj göndərin. Hər şey düzdürsə, cavab yazmağa ehtiyac yoxdur: menecer sifarişi təsdiqləyəcək və sizə ayrıca bildiriş gələcək."].join("\n")
}
/** A list template's whole message stays inside Meta's 1024 characters; a longer order goes on one line. */
const LIST_MESSAGE_MAX = 1024
/** Room for the lines inside Meta's 1024-character body, next to the template's own words. */
const RECEIPT_LINES_MAX = 700
/** WhatsApp takes plain text only inside a day of the customer's last message; an hour is kept in hand. */
const FREE_TEXT_WINDOW_MS = 23 * 60 * 60_000

export type PharmacyReceipt =
  | { status: "sent"; at: string; messageId: string | null
      /** text — plain text in the open chat; list / review / received — the template that went; pdf — before 2026-12-13. */
      format?: "text" | "list" | "review" | "received" | "pdf"; pdfSkipped?: string
      /** The pharmacy answered the list in WhatsApp (whatsapp-orders/agent.ts): when, and whether it changed the order. */
      review?: { at: string; changed: boolean; corrections: number } }
  | { status: "failed"; at: string; error: string; pdfSkipped?: string }
  | { status: "not_connected" | "no_number"; at: string }

type ReceiptLine = Omit<OrderTextLine, "unitPrice" | "lineTotal"> & Partial<Pick<OrderTextLine, "unitPrice" | "lineTotal">>

/**
 * The order's lines as the pharmacy reads them in a template: the catalog name of a found line, the
 * caller's own words for one the manager still has to find, the quantity, the price and the line's sum.
 * Whole lines only; what does not fit is counted, not cut in the middle.
 */
export function receiptLines(lines: ReceiptLine[]): string {
  return orderListOneLine(lines.map(line => ({ ...line, unitPrice: line.unitPrice ?? null, lineTotal: line.lineTotal ?? null })), RECEIPT_LINES_MAX)
}

/**
 * The order as the call confirmed it. Owner 2026-12-10, call e78377dd (TS-1012): the second reader's lines
 * (marked «(transkriptdən)») went to the pharmacy in its receipt — «Qlikonem M 80 qutu» it never ordered, and
 * «Feliks» next to the «Teriks» the agent had put right. Those lines are the manager's to check: the receipt holds
 * only what the agent wrote on the call, and their total. The manager's confirmation later carries the whole order.
 */
export function confirmedOnCall<T extends { totalAmount: Prisma.Decimal; lines: Array<{ spokenText: string; lineTotal: Prisma.Decimal | null }> }>(order: T): T {
  const lines = order.lines.filter(line => !line.spokenText.endsWith(TRANSCRIPT_LINE_MARK))
  if (lines.length === order.lines.length) return order
  const totalAmount = lines.reduce((sum, line) => line.lineTotal ? sum.plus(line.lineTotal) : sum, new Prisma.Decimal(0))
  return { ...order, lines, totalAmount }
}

/** One plain-text message into the pharmacy's chat; the provider's id of it, or null when it did not go. */
type SendText = (input: { organizationId: string; conversationId: string; channelConfigId: string; to: string; body: string
  metadata: Record<string, unknown> }) => Promise<{ messageId: string | null } | null>

type PharmacyDeps = { fetch?: Fetch; now?: () => Date; sender?: (orgId: string) => Promise<WhatsAppConfig | null>
  /** Meta refused the PDF after accepting it: send the plain message, and say why on the order. */
  pdfFailed?: string
  /** Meta refused the list after accepting it (its text, or the template that asks for corrections): the older template, once. */
  listRefused?: string
  /** Plain text into the chat (the inbox's own sender by default), while WhatsApp's day is open. */
  sendText?: SendText }

/** The inbox's sender: it records the message in the conversation, as a person's or the order agent's reply is. */
const sendChatText: SendText = async (input) => {
  const { sendConversationReply } = await import("@/lib/inbox/send-conversation-reply")
  const result = await sendConversationReply({ organizationId: input.organizationId, channel: "whatsapp", to: input.to, body: input.body,
    conversationId: input.conversationId, channelConfigId: input.channelConfigId, extraMetadata: input.metadata })
  if (!result.success) return null
  const id = (result.data as { id?: unknown } | undefined)?.id
  const row = typeof id === "string" ? await prisma.channelMessage.findFirst({ where: { id, organizationId: input.organizationId }, select: { externalId: true } }) : null
  return { messageId: row?.externalId ?? null }
}

/** What marks a message of the pharmacy's chat as the order line's own (the order agent reads it as its own words). */
const receiptMetadata = (orderId: string) => ({ pharmacyChatOrder: true, phoneOrderReceipt: orderId })

/**
 * The review template is ours to put into the sender's account: asked for once when Meta holds none, and
 * used once Meta approved it. A refusal changes nothing — the older receipt goes meanwhile.
 */
async function submitTemplate(sender: WhatsAppConfig, doFetch: Fetch, name: string, text: string, sample: string[]) {
  if (!sender.businessAccountId) return
  templateChecks.set(`${sender.businessAccountId}:${name}`, { at: Date.now(), state: "other" })
  try {
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.businessAccountId}/message_templates`, { method: "POST",
      headers: { Authorization: `Bearer ${sender.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, language: "az", category: "UTILITY",
        components: [{ type: "BODY", text, example: { body_text: [sample] } }] }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS) })
    // Meta's own code when it refuses (too many values for the words around them, a name already there): never the text.
    const refused = response.ok ? null : await response.json().catch(() => null) as { error?: { code?: number; error_subcode?: number } } | null
    console.log(`[phone-order] template submitted ${JSON.stringify({ name, status: response.status,
      ...(refused?.error ? { code: refused.error.code, subcode: refused.error.error_subcode } : {}) })}`)
  } catch { /* asked again after the next look that finds none */ }
}

/** Every list template, one after another: an order of any length finds its own the next time. */
async function submitListTemplates(sender: WhatsAppConfig, doFetch: Fetch) {
  const samples = ["Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN", "No-şpa 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN"]
  const missing = Array.from({ length: PHARMACY_LIST_TEMPLATE_LINES }, (_, index) => index + 1)
  // Remembered first: a second order ending meanwhile does not submit them again.
  for (const lines of missing) templateChecks.set(`${sender.businessAccountId}:${pharmacyListTemplate(lines)}`, { at: Date.now(), state: "other" })
  for (const lines of missing) {
    await submitTemplate(sender, doFetch, pharmacyListTemplate(lines), listTemplateBody(lines),
      ["TS-1012", ...Array.from({ length: lines }, (_, index) => samples[index % samples.length]), "165.00"])
  }
}

type ReceiptMessage = { name: string; format: "list" | "review" | "received"; body: string[] }

/** Which template carries the list now: a row a line, then the one that asks for corrections, each once Meta approved it. */
async function receiptTemplate(sender: WhatsAppConfig, label: string, lines: ReceiptLine[], total: string, doFetch: Fetch): Promise<ReceiptMessage> {
  const onOneLine = [label, receiptLines(lines), total]
  const rows = lines.map(line => oneLine(orderLineText({ ...line, unitPrice: line.unitPrice ?? null, lineTotal: line.lineTotal ?? null }), 300))
  if (rows.length >= 1 && rows.length <= PHARMACY_LIST_TEMPLATE_LINES) {
    const values = [label, ...rows, total]
    const state = await templateState(sender, pharmacyListTemplate(rows.length), doFetch)
    if (state === "missing") void submitListTemplates(sender, doFetch)
    if (state === "utility" && listTemplateBody(rows.length).length + values.join("").length <= LIST_MESSAGE_MAX) {
      return { name: pharmacyListTemplate(rows.length), format: "list", body: values }
    }
  }
  const state = await templateState(sender, PHARMACY_REVIEW_TEMPLATE, doFetch)
  if (state === "utility") return { name: PHARMACY_REVIEW_TEMPLATE, format: "review", body: onOneLine }
  if (state === "missing") void submitTemplate(sender, doFetch, PHARMACY_REVIEW_TEMPLATE, REVIEW_TEMPLATE_BODY, REVIEW_TEMPLATE_SAMPLE)
  return { name: PHARMACY_RECEIPT_TEMPLATE, format: "received", body: onOneLine }
}

/**
 * Send the pharmacy its list once, on the number it called from; claimed first (pharmacyReceipt still empty).
 *
 * Owner, 2026-12-13: as text, not as the PDF — the pharmacy reads what it ordered (name, quantity, price,
 * total) and answers in the same chat with what to correct; the PDF comes with the manager's confirmation.
 * The list is written into the pharmacy's WhatsApp conversation and the order remembers that conversation:
 * an answer there is the order agent's to read against this order (whatsapp-orders/review.ts). Plain text
 * while the pharmacy wrote to this number in the last day — every line on its own row; a template otherwise,
 * the only thing WhatsApp lets a company send first.
 */
export async function sendPharmacyReceipt(db: PrismaClient, orgId: string, orderId: string,
  deps: PharmacyDeps = {}): Promise<PharmacyReceipt | null> {
  const now = deps.now ?? (() => new Date())
  return runWithTenant(orgId, async () => {
    const claimed = await db.pharmacyPhoneOrder.updateMany({
      where: { id: orderId, organizationId: orgId, pharmacyReceipt: { equals: Prisma.DbNull } },
      data: { pharmacyReceipt: { status: "sending", at: now().toISOString() } },
    })
    if (claimed.count !== 1) return null
    const found = await db.pharmacyPhoneOrder.findFirst({ where: { id: orderId, organizationId: orgId },
      select: { number: true, totalAmount: true, callerPhone: true, callStartedAt: true, pharmacyName: true, company: { select: { name: true } },
        lines: { orderBy: { position: "asc" }, select: { status: true, productName: true, sourceName: true, spokenText: true, quantity: true,
          unit: true, unitPrice: true, lineTotal: true } } } })
    if (!found) return null
    const order = confirmedOnCall(found)
    const record = async (receipt: PharmacyReceipt, conversationId?: string) => {
      await db.pharmacyPhoneOrder.updateMany({ where: { id: orderId, organizationId: orgId },
        data: { pharmacyReceipt: receipt, ...(conversationId ? { conversationId } : {}) } })
      return receipt
    }
    const at = () => now().toISOString()
    const phone = decryptForTenantBound(orgId, PHONE_ORDERS_TABLE, "callerPhone", order.callerPhone)
    if (!/^\+[1-9]\d{7,14}$/u.test(phone)) return record({ status: "no_number", at: at() })
    const sender = await (deps.sender ?? ((id: string) => phoneOrderSender(id, db)))(orgId)
    if (!sender) return record({ status: "not_connected", at: at() })
    const doFetch = deps.fetch ?? fetch
    const label = phoneOrderLabel(order.number)
    const text = orderReceiptText(label, order)
    const waId = phone.slice(1)
    // The pharmacy's conversation with the company, as its own first message would open it (the webhook
    // keys a WhatsApp conversation by the sender's number): the list is read there by people and by the agent.
    const conversation = await db.socialConversation.upsert({
      where: { organizationId_platform_externalId: { organizationId: orgId, platform: "whatsapp", externalId: waId } },
      create: { organizationId: orgId, platform: "whatsapp", externalId: waId, channelConfigId: sender.id,
        contactName: order.company?.name ?? order.pharmacyName ?? "", lastMessage: text.slice(0, 200), lastMessageAt: now() },
      update: {}, select: { id: true },
    }).catch(() => null)
    const pdfSkipped = deps.pdfFailed
    const plainOnly = Boolean(pdfSkipped ?? deps.listRefused)
    if (conversation && !plainOnly) {
      const wrote = await db.channelMessage.findFirst({ where: { organizationId: orgId, conversationId: conversation.id, direction: "inbound",
        channelType: "whatsapp", channelConfigId: sender.id, historyImportedAt: null, createdAt: { gt: new Date(now().getTime() - FREE_TEXT_WINDOW_MS) } },
        select: { id: true } })
      const sent = wrote ? await (deps.sendText ?? sendChatText)({ organizationId: orgId, conversationId: conversation.id, channelConfigId: sender.id,
        to: waId, body: text, metadata: receiptMetadata(orderId) }).catch(() => null) : null
      if (sent) return record({ status: "sent", at: at(), messageId: sent.messageId, format: "text" }, conversation.id)
    }
    const total = order.totalAmount.toFixed(2)
    const template: ReceiptMessage = plainOnly ? { name: PHARMACY_RECEIPT_TEMPLATE, format: "received", body: [label, receiptLines(order.lines), total] }
      : await receiptTemplate(sender, label, order.lines, total, doFetch)
    const result = await sendTemplate(sender, phone, { name: template.name, body: template.body }, doFetch)
    if (!result.ok) return record({ status: "failed", at: at(), error: result.error, ...(pdfSkipped ? { pdfSkipped } : {}) })
    if (conversation) {
      // The template's own words are Meta's; the conversation keeps what the pharmacy was told.
      await db.channelMessage.create({ data: { organizationId: orgId, channelConfigId: sender.id, direction: "outbound", channelType: "whatsapp",
        from: sender.phoneNumberId, to: waId, body: text, status: "sent", externalId: result.id ?? undefined, conversationId: conversation.id,
        createdAt: now(), metadata: { channel: "whatsapp", template: template.name, ...(result.id ? { waMessageId: result.id } : {}), ...receiptMetadata(orderId) } } })
        .then(() => db.socialConversation.updateMany({ where: { id: conversation.id, organizationId: orgId },
          data: { lastMessage: text.slice(0, 200), lastMessageAt: now() } }))
        .catch((error: unknown) => console.warn("[phone-order] receipt not written to the chat", error instanceof Error ? error.name : typeof error))
    }
    return record({ status: "sent", at: at(), messageId: result.id, format: template.format, ...(pdfSkipped ? { pdfSkipped } : {}) }, conversation?.id)
  })
}

/* ─── The pharmacy hears the manager's decision ────────────────────── */

/** Owner, 2026-10-27 («подходит»): confirmed or rejected, to the number that called. */
export const PHARMACY_DECISION_TEMPLATES = { confirmed: "phone_order_confirmed", rejected: "phone_order_rejected" } as const

export type PharmacyNotice =
  | { status: "sent"; kind: "confirmed" | "rejected"; at: string; messageId: string | null; format?: "pdf"; pdfSkipped?: string }
  | { status: "failed"; kind: "confirmed" | "rejected"; at: string; error: string; pdfSkipped?: string }
  | { status: "not_connected" | "no_number"; kind: "confirmed" | "rejected"; at: string }

/** A template text parameter: one line, no tabs or runs of spaces (Meta refuses them), at most `max` characters. */
function oneLine(text: string, max: number) {
  return text.replace(/\s+/gu, " ").trim().slice(0, max) || "—"
}

/**
 * Tell the pharmacy that its order was confirmed or rejected, once, on the
 * number it called from — a landline in 1C has no WhatsApp. Claimed first
 * (pharmacyNotice still empty), so a repeated decision never sends twice.
 */
export async function notifyPharmacyOfDecision(db: PrismaClient, orgId: string, orderId: string,
  deps: PharmacyDeps = {}): Promise<PharmacyNotice | null> {
  const now = deps.now ?? (() => new Date())
  return runWithTenant(orgId, async () => {
    const order = await db.pharmacyPhoneOrder.findFirst({ where: { id: orderId, organizationId: orgId },
      select: { number: true, status: true, totalAmount: true, rejectReason: true, callerPhone: true, callStartedAt: true, confirmedAt: true,
        pharmacyName: true, company: { select: { name: true } },
        lines: { orderBy: { position: "asc" }, select: { status: true, productName: true, sourceName: true, spokenText: true, quantity: true,
          unit: true, unitPrice: true, lineTotal: true } } } })
    if (!order || (order.status !== "confirmed" && order.status !== "rejected")) return null
    const kind = order.status
    const claimed = await db.pharmacyPhoneOrder.updateMany({
      where: { id: orderId, organizationId: orgId, pharmacyNotice: { equals: Prisma.DbNull } },
      data: { pharmacyNotice: { status: "sending", kind, at: now().toISOString() } },
    })
    if (claimed.count !== 1) return null
    const record = async (notice: PharmacyNotice) => {
      await db.pharmacyPhoneOrder.updateMany({ where: { id: orderId, organizationId: orgId }, data: { pharmacyNotice: notice } })
      return notice
    }
    const at = () => now().toISOString()
    const phone = decryptForTenantBound(orgId, PHONE_ORDERS_TABLE, "callerPhone", order.callerPhone)
    if (!/^\+[1-9]\d{7,14}$/u.test(phone)) return record({ status: "no_number", kind, at: at() })
    const sender = await (deps.sender ?? ((id: string) => phoneOrderSender(id, db)))(orgId)
    if (!sender) return record({ status: "not_connected", kind, at: at() })
    const label = phoneOrderLabel(order.number)
    let pdfSkipped: string | undefined
    if (kind === "confirmed") {
      const withPdf = deps.pdfFailed ? { ok: false as const, pdfSkipped: deps.pdfFailed }
        : await sendOrderDocument(sender, phone, PDF_TEMPLATES.confirmed,
          orderDocument(order, { kind: "confirmed", at: order.confirmedAt ?? now() }), deps.fetch ?? fetch)
      if (withPdf.ok) return record({ status: "sent", kind, at: at(), messageId: withPdf.id, format: "pdf" })
      logPdfSkipped(orderId, PDF_TEMPLATES.confirmed, withPdf.pdfSkipped)
      pdfSkipped = withPdf.pdfSkipped
    }
    const result = await sendTemplate(sender, phone, {
      name: PHARMACY_DECISION_TEMPLATES[kind],
      body: kind === "confirmed" ? [label, order.totalAmount.toFixed(2)] : [label, oneLine(order.rejectReason ?? "", 300)],
    }, deps.fetch ?? fetch)
    return record(result.ok ? { status: "sent", kind, at: at(), messageId: result.id, pdfSkipped }
      : { status: "failed", kind, at: at(), error: result.error, pdfSkipped })
  })
}

/* ─── Meta refuses a message after accepting it ────────────────────── */

/**
 * Meta answers a send with a message id and only later, on the webhook, says
 * whether it was delivered. Owner's call 2026-10-29: both messages of TS-1005
 * were accepted, then failed 10 s later («Business eligibility payment
 * issue», 131042), and the card kept saying "sent". A failure for a message
 * one of the order's notices sent turns that notice into failed, with Meta's
 * code; the card shows it in red like any other failure.
 */
export async function recordPhoneOrderMessageFailure(db: PrismaClient, orgId: string, messageId: string, code: unknown, now = new Date(),
  deps: Omit<PharmacyDeps, "pdfFailed" | "listRefused" | "now"> = {}) {
  const error = `meta_${typeof code === "number" || typeof code === "string" ? String(code).slice(0, 16) : "unknown"}`
  return runWithTenant(orgId, async () => {
    let changed = 0
    const managers = await db.pharmacyPhoneOrder.findMany({
      where: { organizationId: orgId, managerNotice: { path: ["messageIds"], array_contains: [messageId] } },
      select: { id: true, managerNotice: true },
    })
    for (const order of managers) {
      const notice = order.managerNotice as { status?: unknown; sent?: unknown } | null
      if (notice?.status !== "sent") continue
      const sent = typeof notice.sent === "number" ? Math.max(0, notice.sent - 1) : 0
      changed += (await db.pharmacyPhoneOrder.updateMany({ where: { id: order.id, organizationId: orgId },
        data: { managerNotice: { status: "failed", at: now.toISOString(), error, sent } } })).count
    }
    for (const column of ["pharmacyReceipt", "pharmacyNotice"] as const) {
      const orders = await db.pharmacyPhoneOrder.findMany({
        where: { organizationId: orgId, [column]: { path: ["messageId"], equals: messageId } },
        select: { id: true, [column]: true },
      }) as Array<{ id: string } & Record<typeof column, unknown>>
      for (const order of orders) {
        const previous = order[column] as { status?: unknown; kind?: unknown; format?: unknown } | null
        if (previous?.status !== "sent") continue
        // The list after the call went as text or by the template that asks for corrections, and Meta refused
        // it afterwards: the pharmacy still learns what was written down, by the older template, once.
        const listRefused = column === "pharmacyReceipt" && (previous.format === "text" || previous.format === "list" || previous.format === "review")
        if (previous.format === "pdf" || listRefused) {
          // The PDF itself was refused (its file, its template): the pharmacy
          // still gets the plain message, once — the column is freed only
          // while it still names this message, and the send claims it again.
          const freed = await db.pharmacyPhoneOrder.updateMany({ where: { id: order.id, organizationId: orgId,
            [column]: { path: ["messageId"], equals: messageId } }, data: { [column]: Prisma.DbNull } })
          if (freed.count !== 1) continue
          const resend = { ...deps, ...(listRefused ? { listRefused: error } : { pdfFailed: error }), now: () => now }
          await (column === "pharmacyReceipt" ? sendPharmacyReceipt(db, orgId, order.id, resend) : notifyPharmacyOfDecision(db, orgId, order.id, resend))
          changed += 1
          continue
        }
        changed += (await db.pharmacyPhoneOrder.updateMany({ where: { id: order.id, organizationId: orgId },
          data: { [column]: { status: "failed", at: now.toISOString(), error, ...(previous.kind ? { kind: previous.kind } : {}) } } })).count
      }
    }
    return changed
  })
}
