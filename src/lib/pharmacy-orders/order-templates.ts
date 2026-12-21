import { phoneOrderPdf } from "@/lib/pharmacy-orders/order-pdf"
import type { WhatsAppConfig } from "@/lib/whatsapp"

/**
 * The WhatsApp templates the phone orders speak with, and the CRM putting them into a number's account itself.
 *
 * Meta approves templates per WhatsApp account. The first company's were made by hand in WhatsApp Manager; only the
 * list's and the review's were the CRM's own, asked for when the first order ended. So the second company's first
 * order (2026-12-14) found none: the pharmacy heard nothing, neither its list nor the manager's decision, and the
 * card said «meta_132001». Now every template a phone order needs is asked for as soon as a line has a number
 * (the catalog's half-hour tick), before anybody calls. What Meta already holds is never touched, whatever its state.
 */

export const GRAPH_API_BASE = "https://graph.facebook.com/v21.0"
export const SEND_TIMEOUT_MS = 8_000
type Fetch = typeof fetch

/** The managers' message about a new order; a button opens the order's card. */
export const PHONE_ORDER_NOTICE_TEMPLATE = "phone_order_new"
/** The pharmacy's list after the call, in the words used before the pharmacy could answer it. */
export const PHARMACY_RECEIPT_TEMPLATE = "phone_order_received"
/** Owner, 2026-10-27 («подходит»): confirmed or rejected, to the number that called. */
export const PHARMACY_DECISION_TEMPLATES = { confirmed: "phone_order_confirmed", rejected: "phone_order_rejected" } as const
/** The confirmed order as a file. */
export const PHARMACY_PDF_TEMPLATE = "phone_order_confirmed_pdf"
/** Owner, 2026-12-13: the pharmacy reads its order as text and writes back what to correct. */
export const PHARMACY_REVIEW_TEMPLATE = "phone_order_review"
/**
 * Owner, 2026-12-13 (TS-1017: eight products in one run of text): «делай как список нумеруя». A template's value
 * holds no line break, so the rows are the template's own: one template per number of lines, the order's lines its
 * values. Until Meta approves the one an order needs, its lines go numbered on one line.
 */
export const PHARMACY_LIST_TEMPLATE_LINES = 12
export const pharmacyListTemplate = (lines: number) => `phone_order_list_${lines}`
/** What a list template holds: the number, a row per line, the total, how to correct it. */
export function listTemplateBody(lines: number) {
  const rows = Array.from({ length: lines }, (_, index) => `${index + 1}. {{${index + 2}}}`)
  return [`Salam! {{1}} nömrəli sifarişiniz qeydə alındı:`, "", ...rows, "", `Sifarişin ümumi məbləği: {{${lines + 2}}} AZN.`, "",
    "Düzəliş lazımdırsa, bu mesaja cavab yazın və ya səsli mesaj göndərin. Hər şey düzdürsə, cavab yazmağa ehtiyac yoxdur: menecer sifarişi təsdiqləyəcək və sizə ayrıca bildiriş gələcək."].join("\n")
}

/* ─── What Meta says of a template now ─────────────────────────────── */

const TEMPLATE_CHECK_MS = 10 * 60_000
/** Meta's word on one of our templates: usable as a utility message, there but not that, or not there at all. */
export type TemplateState = "utility" | "other" | "missing"
const templateChecks = new Map<string, { at: number; state: TemplateState }>()

/** The Azerbaijani template of this name in the sender's account, as Meta holds it now; null — Meta could not be asked. */
export async function templateState(sender: WhatsAppConfig, name: string, doFetch: Fetch, now = Date.now()): Promise<TemplateState | null> {
  if (!sender.businessAccountId) return null
  const key = `${sender.businessAccountId}:${name}`
  const cached = templateChecks.get(key)
  if (cached && now - cached.at < TEMPLATE_CHECK_MS) return cached.state
  const own = await heldTemplates(sender, name, doFetch)
  // A failed look is not remembered: the next message asks again.
  if (!own) return null
  const mine = own.filter(template => template.name === name)
  const state: TemplateState = mine.some(template => template.status === "APPROVED" && template.category === "UTILITY") ? "utility"
    : mine.length ? "other" : "missing"
  templateChecks.set(key, { at: now, state })
  return state
}

/** The account's Azerbaijani templates whose name holds these words (Meta's own filter); null — Meta could not be asked. */
async function heldTemplates(sender: WhatsAppConfig, name: string, doFetch: Fetch) {
  try {
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.businessAccountId}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,category,language&limit=200`,
      { headers: { Authorization: `Bearer ${sender.accessToken}` }, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) })
    const body = await response.json().catch(() => null) as { data?: Array<{ name?: string; status?: string; category?: string; language?: string }> } | null
    return response.ok && body?.data ? body.data.filter(template => template.language === "az") : null
  } catch { return null }
}

/* ─── Asking Meta for the missing ones ─────────────────────────────── */

export type PhoneOrderTemplateWords = {
  /** The company as its pharmacies know it (the line's «company name» setting). */
  company: string
  /** The company's own address in the CRM: the managers' button opens the order's card there. */
  crmOrigin: string
}

type Component = Record<string, unknown>
const body = (text: string, sample: string[]): Component => ({ type: "BODY", text, example: { body_text: [sample] } })
const SAMPLE_LINES = ["Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN", "No-şpa 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN"]

/** Every template but the file's, as it is submitted: the wording the first company's pharmacies already read. */
export function phoneOrderTemplates(words: PhoneOrderTemplateWords): Array<{ name: string; components: Component[] }> {
  return [
    { name: PHARMACY_RECEIPT_TEMPLATE, components: [body("Salam! Sifarişiniz {{1}} qəbul edildi.\n{{2}}\nCəmi: {{3}} AZN. Menecer yoxladıqdan sonra təsdiq barədə ayrıca bildiriş alacaqsınız.",
      ["TS-1005", "No-şpa 40 mq — 10 qutu; Ketonal 100 mq — 5 qutu; Paracetamol 500 mq — 2 qutu", "84.60"])] },
    { name: PHARMACY_DECISION_TEMPLATES.confirmed, components: [body(`Sifarişiniz {{1}} qəbul olundu.\nMəbləğ: {{2}} AZN.\nTəşəkkür edirik, ${words.company}.`, ["TS-1004", "29.92"])] },
    { name: PHARMACY_DECISION_TEMPLATES.rejected, components: [body(`Sifarişiniz {{1}} qəbul olunmadı.\nSəbəb: {{2}}\nSuallar üçün ${words.company} menecerinə müraciət edin.`, ["TS-1004", "Məhsul anbarda yoxdur"])] },
    { name: PHONE_ORDER_NOTICE_TEMPLATE, components: [body("Yeni telefon sifarişi {{1}} daxil oldu.\nAptek: {{2}}\nMəbləğ: {{3}} AZN\nZəhmət olmasa sifarişi yoxlayın.", ["TS-1004", "Nur Aptek", "29.92"]),
      { type: "BUTTONS", buttons: [{ type: "URL", text: "Sifarişi aç", url: `${words.crmOrigin}/orders/{{1}}`, example: [`${words.crmOrigin}/orders/cmexample0001`] }] }] },
    { name: PHARMACY_REVIEW_TEMPLATE, components: [body("Sifarişiniz {{1}} qeydə alındı: {{2}}. Cəmi: {{3}} AZN. Düzəliş lazımdırsa, bu mesaja cavab yazın və ya səsli mesaj göndərin.",
      ["TS-1012", SAMPLE_LINES.join("; "), "165.00"])] },
    ...Array.from({ length: PHARMACY_LIST_TEMPLATE_LINES }, (_, index) => index + 1).map(lines => ({ name: pharmacyListTemplate(lines),
      components: [body(listTemplateBody(lines), ["TS-1012", ...Array.from({ length: lines }, (_, row) => SAMPLE_LINES[row % SAMPLE_LINES.length]), "165.00"])] })),
  ]
}

/** A template Meta refused is not asked for again the same day: the answer would be the same. */
const ASK_AGAIN_MS = 24 * 60 * 60_000
const asked = new Map<string, number>()

/**
 * Put the missing templates into the sender's account; the names asked for now. Null — there is no account to ask, or
 * Meta did not answer what it holds: nothing is submitted blindly.
 */
export async function ensurePhoneOrderTemplates(sender: WhatsAppConfig, words: PhoneOrderTemplateWords, doFetch: Fetch = fetch,
  now = Date.now()): Promise<string[] | null> {
  if (!sender.businessAccountId) return null
  const held = await heldTemplates(sender, "phone_order", doFetch)
  if (!held) return null
  const key = (name: string) => `${sender.businessAccountId}:${name}`
  const wanted = (name: string) => !held.some(template => template.name === name) && now - (asked.get(key(name)) ?? -Infinity) >= ASK_AGAIN_MS
  const missing = phoneOrderTemplates(words).filter(template => wanted(template.name))
  const file = wanted(PHARMACY_PDF_TEMPLATE)
  // Remembered first: a second order ending meanwhile does not ask for them again.
  for (const name of [...missing.map(template => template.name), ...(file ? [PHARMACY_PDF_TEMPLATE] : [])]) {
    asked.set(key(name), now)
    templateChecks.set(key(name), { at: now, state: "other" })
  }
  for (const template of missing) await submitTemplate(sender, doFetch, template.name, template.components)
  if (!file) return missing.map(template => template.name)
  const handle = await sampleFile(sender, words, doFetch)
  // No sample, no file template: the confirmation goes as plain text, and the file is asked for another day.
  if (!handle) { console.warn("[phone-order] the file template has no sample: not submitted"); return missing.map(template => template.name) }
  await submitTemplate(sender, doFetch, PHARMACY_PDF_TEMPLATE, [{ type: "HEADER", format: "DOCUMENT", example: { header_handle: [handle] } },
    body("Sifarişiniz {{1}} təsdiqləndi. Cəmi: {{2}} AZN. Təsdiqlənmiş sifariş əlavə olunmuş faylda.", ["TS-1005", "165.00"])])
  return [...missing.map(template => template.name), PHARMACY_PDF_TEMPLATE]
}

async function submitTemplate(sender: WhatsAppConfig, doFetch: Fetch, name: string, components: Component[]) {
  try {
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.businessAccountId}/message_templates`, { method: "POST",
      headers: { Authorization: `Bearer ${sender.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, language: "az", category: "UTILITY", components }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS) })
    // Meta's own code when it refuses (too many values for the words around them, a name already there): never the text.
    const refused = response.ok ? null : await response.json().catch(() => null) as { error?: { code?: number; error_subcode?: number } } | null
    console.log(`[phone-order] template submitted ${JSON.stringify({ name, status: response.status,
      ...(refused?.error ? { code: refused.error.code, subcode: refused.error.error_subcode } : {}) })}`)
  } catch { console.warn(`[phone-order] template not submitted ${JSON.stringify({ name })}`) }
}

/** Meta wants an example of the file a template carries: an invented order, uploaded to the app the number's key belongs to. */
async function sampleFile(sender: WhatsAppConfig, words: PhoneOrderTemplateWords, doFetch: Fetch): Promise<string | null> {
  const ask = async (path: string, init: RequestInit) => {
    const response = await doFetch(`${GRAPH_API_BASE}/${path}`, { ...init, signal: AbortSignal.timeout(20_000) })
    return response.ok ? await response.json().catch(() => null) as { id?: unknown; h?: unknown } | null : null
  }
  try {
    const headers = { Authorization: `Bearer ${sender.accessToken}` }
    const app = await ask("app?fields=id", { headers })
    if (typeof app?.id !== "string") return null
    const taken = new Date("2026-12-01T08:00:00Z")
    const bytes = phoneOrderPdf({ company: words.company, label: "TS-1005", takenAt: taken, pharmacy: "Nur Aptek", status: { kind: "confirmed", at: taken },
      total: "165.00", lines: [{ name: "Ketonal 2 ml № 10", found: true, quantity: 5, unit: "qutu", price: "8.00", total: "40.00" },
        { name: "No-şpa 40 mq № 25", found: true, quantity: 10, unit: "qutu", price: "12.50", total: "125.00" }] })
    const upload = await ask(`${app.id}/uploads?file_name=order.pdf&file_length=${bytes.length}&file_type=application/pdf`, { method: "POST", headers })
    if (typeof upload?.id !== "string") return null
    const done = await ask(upload.id, { method: "POST", headers: { Authorization: `OAuth ${sender.accessToken}`, file_offset: "0" }, body: bytes })
    return typeof done?.h === "string" ? done.h : null
  } catch { return null }
}
