import { PDFDocument, StandardFonts } from "pdf-lib"
import { configuredSigningBaseUrl } from "@/lib/esign/signing-base-url"
import { signedCopyTemplate, signingInvitationTemplate } from "@/lib/esign/whatsapp-delivery"
import type { SigningTemplateKind } from "@/lib/whatsapp-number-notice"
import type { WhatsAppConfig } from "@/lib/whatsapp"

/**
 * The two WhatsApp templates a signing message needs, and the CRM putting them into the sender's account itself.
 *
 * Since 2026-12-01 the invitation to sign and the signed copy were to go in WhatsApp from LeadDrive's own number,
 * by two templates «the owner creates in WhatsApp Manager». Nobody did: on 2026-12-22 the number held neither,
 * every invitation had gone by e-mail only, and a signer with a phone number and no e-mail had been sent nothing.
 * Owner, that day: «Сделать оба». So the CRM asks Meta for them, the way it already does for the phone orders'
 * templates (lib/pharmacy-orders/order-templates): once an hour it looks at what the account holds and submits
 * what is missing, in the three languages a signer may read. What Meta already holds — approved, waiting or
 * refused — is never touched: the same words would get the same answer.
 *
 * Until Meta approves a template nothing changes for a signer: the send answers «unavailable» and the invitation
 * goes by e-mail, as before (lib/esign/whatsapp-delivery).
 */

const GRAPH_API_BASE = "https://graph.facebook.com/v21.0"
const ASK_TIMEOUT_MS = 8_000
const UPLOAD_TIMEOUT_MS = 20_000
type Fetch = typeof fetch
type Component = Record<string, unknown>

/** The languages a signer is written to; the sender tries the signer's own first, then the others. */
export const SIGNING_TEMPLATE_LANGUAGES = ["az", "ru", "en"] as const
export type SigningTemplateLanguage = (typeof SIGNING_TEMPLATE_LANGUAGES)[number]

/**
 * The words. Meta's rules they are written to: a body neither begins nor ends with a value, a value is a single
 * line, and a utility template only says what happened and what to do — no praise, no offer. The values are the
 * ones `sendSigningInvitation` and `sendSignedCopy` pass, in that order.
 */
const WORDS: Record<SigningTemplateLanguage, {
  /** {{1}} the company, {{2}} the document, {{3}} the last day of the link. */
  invitation: string
  button: string
  /** {{1}} the document. */
  copy: string
  sample: { company: string; document: string; until: string }
}> = {
  az: {
    invitation: "Salam! {{1}} sizə imzalamaq üçün sənəd göndərib: {{2}}. Sənədi açmaq və imzalamaq üçün aşağıdakı düyməni basın. Keçid {{3}} tarixinədək etibarlıdır.",
    button: "Sənədi aç",
    copy: "Sənəd bütün tərəflər tərəfindən imzalanıb: {{1}}. İmzalanmış nüsxə əlavə olunmuş fayldadır.",
    sample: { company: "Nümunə MMC", document: "Xidmət müqaviləsi № 2027-014", until: "31.01.2027" },
  },
  ru: {
    invitation: "Здравствуйте! {{1}} отправила вам документ на подпись: {{2}}. Чтобы открыть и подписать его, нажмите кнопку ниже. Ссылка действует до {{3}} включительно.",
    button: "Открыть документ",
    copy: "Документ подписан всеми сторонами: {{1}}. Подписанный экземпляр находится в приложенном файле.",
    sample: { company: "ООО «Образец»", document: "Договор услуг № 2027-014", until: "31.01.2027" },
  },
  en: {
    invitation: "Hello! {{1}} has sent you a document to sign: {{2}}. Tap the button below to open and sign it. The link works until {{3}} inclusive.",
    button: "Open the document",
    copy: "The document has been signed by everyone: {{1}}. The signed copy is in the attached file.",
    sample: { company: "Sample LLC", document: "Service agreement No. 2027-014", until: "31.01.2027" },
  },
}

export type SigningTemplate = {
  kind: SigningTemplateKind
  name: string
  language: SigningTemplateLanguage
  /** The components as submitted; the copy's file header takes the handle of an uploaded sample. */
  components: (sampleHandle?: string) => Component[]
}

const body = (text: string, sample: string[]): Component => ({ type: "BODY", text, example: { body_text: [sample] } })

/** Every template, as it is submitted. `origin` — where a signing link opens (`https://…`, no trailing slash). */
export function signingTemplates(origin: string, env: Record<string, string | undefined> = process.env): SigningTemplate[] {
  const invitation = signingInvitationTemplate(env)
  const copy = signedCopyTemplate(env)
  return SIGNING_TEMPLATE_LANGUAGES.flatMap((language): SigningTemplate[] => {
    const words = WORDS[language]
    return [
      {
        kind: "invitation", name: invitation, language,
        components: () => [
          body(words.invitation, [words.sample.company, words.sample.document, words.sample.until]),
          // The button's address ends with the signer's token (`urlSuffix` of the send).
          { type: "BUTTONS", buttons: [{ type: "URL", text: words.button, url: `${origin}/sign/{{1}}`, example: [`${origin}/sign/sample-signing-link`] }] },
        ],
      },
      {
        kind: "copy", name: copy, language,
        components: (sampleHandle) => [
          { type: "HEADER", format: "DOCUMENT", example: { header_handle: [sampleHandle ?? ""] } },
          body(words.copy, [words.sample.document]),
        ],
      },
    ]
  })
}

/** One of our templates as Meta holds it now. */
export type HeldSigningTemplate = { kind: SigningTemplateKind; name: string; language: string; status: string; category: string }

/** The account's templates of exactly this name, in every language; null — Meta could not be asked. */
async function heldByName(sender: WhatsAppConfig, kind: SigningTemplateKind, name: string, doFetch: Fetch): Promise<HeldSigningTemplate[] | null> {
  try {
    const response = await doFetch(
      `${GRAPH_API_BASE}/${sender.businessAccountId}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,category,language&limit=200`,
      { headers: { Authorization: `Bearer ${sender.accessToken}` }, signal: AbortSignal.timeout(ASK_TIMEOUT_MS) },
    )
    const answer = (await response.json().catch(() => null)) as { data?: Array<{ name?: string; status?: string; category?: string; language?: string }> } | null
    if (!response.ok || !Array.isArray(answer?.data)) return null
    // Meta's `name` is a search: «contract_sign_request_v2» answers it too.
    return answer.data
      .filter((template) => template.name === name && typeof template.language === "string")
      .map((template) => ({ kind, name, language: template.language as string, status: String(template.status ?? ""), category: String(template.category ?? "") }))
  } catch {
    return null
  }
}

/** Does the account hold this template in this language, in any state? English counts in any of its regions. */
function holds(held: HeldSigningTemplate[], template: SigningTemplate): boolean {
  return held.some((row) => row.kind === template.kind
    && (row.language === template.language || (template.language === "en" && row.language.startsWith("en_"))))
}

/** A template Meta refused to take is not asked for again the same day: the answer would be the same. */
const ASK_AGAIN_MS = 24 * 60 * 60_000
const asked = new Map<string, number>()

/** For tests. */
export function resetSigningTemplateRequests(): void {
  asked.clear()
}

export type SigningTemplateUpkeep = {
  /** What the account held when it was asked — before anything was submitted now. */
  held: HeldSigningTemplate[]
  /** What was submitted now and Meta took. */
  submitted: Array<{ kind: SigningTemplateKind; language: SigningTemplateLanguage }>
}

/**
 * Put the missing signing templates into the sender's account. Null — there is no account to ask, or Meta did not
 * say what it holds: nothing is submitted blindly.
 */
export async function ensureSigningTemplates(
  sender: WhatsAppConfig,
  deps: { fetch?: Fetch; now?: number; origin?: string | null; env?: Record<string, string | undefined> } = {},
): Promise<SigningTemplateUpkeep | null> {
  if (!sender.businessAccountId) return null
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? Date.now()
  const env = deps.env ?? process.env
  const origin = deps.origin === undefined ? configuredSigningBaseUrl(env) : deps.origin

  const held: HeldSigningTemplate[] = []
  for (const [kind, name] of [["invitation", signingInvitationTemplate(env)], ["copy", signedCopyTemplate(env)]] as const) {
    const rows = await heldByName(sender, kind, name, doFetch)
    if (!rows) return null
    held.push(...rows)
  }
  // Without the address a link opens at, the invitation's button has nowhere to point: neither is submitted.
  if (!origin) {
    console.warn("[esign] signing templates not submitted: no public address is configured")
    return { held, submitted: [] }
  }

  const key = (template: SigningTemplate) => `${sender.businessAccountId}:${template.name}:${template.language}`
  const missing = signingTemplates(origin, env)
    .filter((template) => !holds(held, template) && now - (asked.get(key(template)) ?? -Infinity) >= ASK_AGAIN_MS)
  // Remembered first: a second run meanwhile does not ask for them again.
  for (const template of missing) asked.set(key(template), now)

  const submitted: SigningTemplateUpkeep["submitted"] = []
  // The copy carries a file, and Meta wants a sample of it: one upload serves every language.
  const sampleHandle = missing.some((template) => template.kind === "copy") ? await sampleDocument(sender, doFetch) : null
  for (const template of missing) {
    if (template.kind === "copy" && !sampleHandle) {
      console.warn(`[esign] template not submitted ${JSON.stringify({ name: template.name, language: template.language, reason: "no_sample" })}`)
      continue
    }
    if (await submit(sender, doFetch, template, sampleHandle ?? undefined)) submitted.push({ kind: template.kind, language: template.language })
  }
  return { held, submitted }
}

async function submit(sender: WhatsAppConfig, doFetch: Fetch, template: SigningTemplate, sampleHandle?: string): Promise<boolean> {
  try {
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.businessAccountId}/message_templates`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sender.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: template.name, language: template.language, category: "UTILITY", components: template.components(sampleHandle) }),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    })
    // Meta's own code when it refuses, never its text: the text can quote the account.
    const refused = response.ok ? null : ((await response.json().catch(() => null)) as { error?: { code?: number; error_subcode?: number } } | null)
    console.log(`[esign] template submitted ${JSON.stringify({ name: template.name, language: template.language, status: response.status,
      ...(refused?.error ? { code: refused.error.code, subcode: refused.error.error_subcode } : {}) })}`)
    return response.ok
  } catch {
    console.warn(`[esign] template not submitted ${JSON.stringify({ name: template.name, language: template.language, reason: "network" })}`)
    return false
  }
}

/** A one-page PDF that says it is a sample: what Meta's reviewer sees as the file the copy template carries. */
export async function sampleSignedDocument(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([595, 842])
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  page.drawText("Sample signed document", { x: 60, y: 760, size: 20, font })
  page.drawText("Service agreement No. 2027-014", { x: 60, y: 724, size: 13, font })
  page.drawText("Signed by both parties. This file is an example of the signed copy.", { x: 60, y: 696, size: 11, font })
  return pdf.save()
}

/** The sample, uploaded to the app the sender's key belongs to; Meta answers with the handle a template quotes. */
async function sampleDocument(sender: WhatsAppConfig, doFetch: Fetch): Promise<string | null> {
  const ask = async (path: string, init: RequestInit) => {
    const response = await doFetch(`${GRAPH_API_BASE}/${path}`, { ...init, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) })
    return response.ok ? ((await response.json().catch(() => null)) as { id?: unknown; h?: unknown } | null) : null
  }
  try {
    const headers = { Authorization: `Bearer ${sender.accessToken}` }
    const app = await ask("app?fields=id", { headers })
    if (typeof app?.id !== "string") return null
    const bytes = await sampleSignedDocument()
    const upload = await ask(`${app.id}/uploads?file_name=signed-copy.pdf&file_length=${bytes.length}&file_type=application/pdf`, { method: "POST", headers })
    if (typeof upload?.id !== "string") return null
    const done = await ask(upload.id, { method: "POST", headers: { Authorization: `OAuth ${sender.accessToken}`, file_offset: "0" }, body: new Uint8Array(bytes) })
    return typeof done?.h === "string" ? done.h : null
  } catch {
    return null
  }
}
