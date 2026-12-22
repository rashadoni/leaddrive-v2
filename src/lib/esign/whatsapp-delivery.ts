/**
 * What a signer gets in WhatsApp (owner 2026-12-01, «Подпись с кодом в
 * WhatsApp»): the invitation with the signing link, the code that confirms the
 * signature, and the signed copy as a PDF.
 *
 * All three go from LeadDrive's own number — the one that already sends the
 * Route Field sign-in codes (src/lib/mtm/whatsapp-login-code.ts) — for every
 * organization. A company therefore sets nothing up, and the text names the
 * company that sent the document.
 *
 * WhatsApp lets a business write first only with a template Meta approved:
 *   • the code      — the «Authentication» template the sign-in codes use;
 *   • the invitation — `contract_sign_request` (utility): body {{1}} company,
 *     {{2}} document, {{3}} last day of the link; a URL button whose address
 *     ends with the signing token;
 *   • the copy      — `contract_signed_copy` (utility): a document header (the
 *     PDF) and body {{1}} document.
 * The CRM submits the two utility templates itself, once an hour, for as long
 * as the sender's account lacks them (lib/esign/signing-templates); until Meta
 * approves them a send answers «unavailable» and the invitation goes by e-mail
 * as before.
 *
 * Deliberately not `sendWhatsAppTemplate`: that writes every message into the
 * sending organization's inbox, and a client's counterparty has no business in
 * LeadDrive Inc.'s inbox. Nothing here is stored, and neither the code nor the
 * token is logged.
 */
import type { WhatsAppConfig } from "@/lib/whatsapp"
import {
  loginCodeSender,
  loginCodeTemporarilyUnavailable,
  sendLoginCodeToWhatsApp,
  templateLanguages,
} from "@/lib/mtm/whatsapp-login-code"

const GRAPH_API_BASE = "https://graph.facebook.com/v21.0"
const SEND_TIMEOUT_MS = 8_000
const UPLOAD_TIMEOUT_MS = 20_000

type Env = Partial<Record<string, string | undefined>>
type Fetch = typeof fetch

export function signingInvitationTemplate(env: Env = process.env): string {
  return env.ESIGN_INVITATION_TEMPLATE?.trim() || "contract_sign_request"
}

export function signedCopyTemplate(env: Env = process.env): string {
  return env.ESIGN_COPY_TEMPLATE?.trim() || "contract_signed_copy"
}

/** The number the signing messages go from, or null when this host has none. */
export async function signingSender(env: Env = process.env): Promise<WhatsAppConfig | null> {
  return loginCodeSender(env)
}

/**
 * Can a code be sent at all right now? Asked when an envelope is sent: a
 * signer is told to confirm by code only on a host that can deliver one.
 */
export function signingCodeAvailable(sender: WhatsAppConfig | null): boolean {
  return sender !== null && !loginCodeTemporarilyUnavailable()
}

export type WhatsAppDelivery =
  | { status: "sent"; messageId: string | null; language: string }
  /** The template is missing or not approved — not this number's fault. */
  | { status: "unavailable"; reason: string }
  | { status: "failed"; reason: string }

const TEMPLATE_MISSING = 132001
const TEMPLATE_UNUSABLE = new Set([132015, 132016])
const UNAVAILABLE_FOR_MS = 10 * 60_000
/** Template name → until when it is known to be unusable. */
const unavailableUntil = new Map<string, number>()

/** For tests. */
export function resetSigningTemplateAvailability(): void {
  unavailableUntil.clear()
}

interface TemplateMessage {
  name: string
  body: string[]
  /** What the URL button's address ends with. */
  urlSuffix?: string
  document?: { id: string; filename: string }
}

/**
 * One template message. The language asked for is tried first and then the
 * others: a template without that translation costs a retry, not the message.
 * Meta's error is returned as its code, never its text — the text can quote
 * the number.
 */
async function sendTemplate(
  sender: WhatsAppConfig,
  to: string,
  template: TemplateMessage,
  language: string | null | undefined,
  deps: { fetch?: Fetch; now?: () => number } = {},
): Promise<WhatsAppDelivery> {
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  if ((unavailableUntil.get(template.name) ?? 0) > now()) return { status: "unavailable", reason: "template_missing" }
  const languages = templateLanguages(language)
  let missing = 0
  for (const code of languages) {
    let response: Response
    try {
      response = await doFetch(`${GRAPH_API_BASE}/${sender.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sender.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: to.replace(/\D/g, ""),
          type: "template",
          template: {
            name: template.name,
            language: { code },
            components: [
              ...(template.document ? [{ type: "header", parameters: [{ type: "document", document: template.document }] }] : []),
              { type: "body", parameters: template.body.map((text) => ({ type: "text", text })) },
              ...(template.urlSuffix
                ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: template.urlSuffix }] }]
                : []),
            ],
          },
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
    } catch (error) {
      return { status: "failed", reason: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network" }
    }
    const body = (await response.json().catch(() => null)) as { messages?: Array<{ id?: string }>; error?: { code?: number } } | null
    if (response.ok) return { status: "sent", messageId: body?.messages?.[0]?.id ?? null, language: code }
    const errorCode = body?.error?.code
    if (errorCode === TEMPLATE_MISSING) {
      missing++
      continue
    }
    if (errorCode !== undefined && TEMPLATE_UNUSABLE.has(errorCode)) {
      unavailableUntil.set(template.name, now() + UNAVAILABLE_FOR_MS)
      return { status: "unavailable", reason: `template_${errorCode}` }
    }
    return { status: "failed", reason: errorCode ? `meta_${errorCode}` : `http_${response.status}` }
  }
  if (missing === languages.length) {
    unavailableUntil.set(template.name, now() + UNAVAILABLE_FOR_MS)
    return { status: "unavailable", reason: "template_missing" }
  }
  return { status: "failed", reason: "no_language" }
}

/** A template parameter is one line: Meta refuses line breaks, tabs and runs of spaces. */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

export async function sendSigningInvitation(
  sender: WhatsAppConfig,
  input: {
    to: string
    /** The company that sent the document. */
    company: string
    /** What is to be signed, as the signer should recognize it. */
    document: string
    /** `31.12.2026` — the last day the link works. */
    validUntil: string
    /** The signing token: the template's button address ends with it. */
    token: string
    language: string | null | undefined
  },
  deps: { fetch?: Fetch; now?: () => number; templateName?: string } = {},
): Promise<WhatsAppDelivery> {
  return sendTemplate(
    sender,
    input.to,
    {
      name: deps.templateName ?? signingInvitationTemplate(),
      body: [oneLine(input.company, 120), oneLine(input.document, 200), input.validUntil],
      urlSuffix: input.token,
    },
    input.language,
    deps,
  )
}

/** The confirmation code, in the template the sign-in codes already use. */
export async function sendSigningCode(
  sender: WhatsAppConfig,
  input: { to: string; code: string; language: string | null | undefined },
  deps: { fetch?: Fetch; now?: () => number } = {},
): Promise<WhatsAppDelivery> {
  return sendLoginCodeToWhatsApp(sender, input, deps)
}

async function uploadPdf(sender: WhatsAppConfig, bytes: Uint8Array, filename: string, doFetch: Fetch): Promise<string | null> {
  try {
    const form = new FormData()
    form.append("messaging_product", "whatsapp")
    form.append("type", "application/pdf")
    // The upload's own name stays ASCII (multipart headers); the signer sees the message's filename.
    const ascii = filename.normalize("NFKD").replace(/[^\x20-\x7e]/gu, "").replace(/\s+/gu, "-") || "document.pdf"
    form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), ascii)
    const response = await doFetch(`${GRAPH_API_BASE}/${sender.phoneNumberId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sender.accessToken}` },
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    })
    const body = (await response.json().catch(() => null)) as { id?: string } | null
    return response.ok && typeof body?.id === "string" ? body.id : null
  } catch {
    return null
  }
}

/** The signed document as a PDF attachment, once everybody has signed. */
export async function sendSignedCopy(
  sender: WhatsAppConfig,
  input: { to: string; document: string; pdf: Uint8Array; filename: string; language: string | null | undefined },
  deps: { fetch?: Fetch; now?: () => number; templateName?: string } = {},
): Promise<WhatsAppDelivery> {
  const doFetch = deps.fetch ?? fetch
  const name = deps.templateName ?? signedCopyTemplate()
  // No upload for a template known to be missing: the file would only be thrown away.
  if ((unavailableUntil.get(name) ?? 0) > (deps.now ?? Date.now)()) return { status: "unavailable", reason: "template_missing" }
  const media = await uploadPdf(sender, input.pdf, input.filename, doFetch)
  if (!media) return { status: "failed", reason: "upload_failed" }
  return sendTemplate(
    sender,
    input.to,
    { name, body: [oneLine(input.document, 200)], document: { id: media, filename: input.filename } },
    input.language,
    deps,
  )
}
