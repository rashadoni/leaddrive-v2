/**
 * Answering ONE message of a thread, and correcting one that is already with the customer.
 *
 * Narmin (Zeytun), 2026-12-20: «Mesajı işarələyib cavab vermək» and, for a message already sent,
 * what the Instagram app offers — delete or edit. Neither Meta API has an edit or an unsend for a
 * message the business sent (WhatsApp Cloud API has only the inbound `edit`/`revoke` webhooks of a
 * Coexistence number; Instagram and Messenger have `reply_to` and no delete). So a correction here
 * is not a rewrite: it is a new message that QUOTES the wrong one, which is what the customer sees
 * in their app anyway, and in the CRM the old message is struck through and points at the new one.
 * Nothing pretends the words on the customer's phone changed.
 *
 * Both ride on the same provider field — WhatsApp `context.message_id`, Meta `reply_to.mid` — so
 * one module holds what is stored and how it is read. Client-safe: the inbox page imports it.
 */

/** Channels whose provider takes a quoted reply. Telegram has its own field and is not wired yet. */
export const QUOTE_CHANNELS: ReadonlySet<string> = new Set(["whatsapp", "instagram", "facebook"])

/** How much of the quoted message is kept beside the reply, so the thread reads without it loaded. */
export const QUOTE_PREVIEW_MAX = 140

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/**
 * The provider's own id for a stored message — a WhatsApp `wamid`, a Meta `mid`.
 *
 * `externalId` carries it for every row this product writes; the two metadata keys are the older
 * shapes still in the table (a WhatsApp row logged by the transport, a Meta send that recorded its
 * ids as a list). A row without one cannot be quoted: the customer's app has no such message.
 */
export function providerMessageId(row: { externalId?: string | null; metadata?: unknown } | null | undefined): string | null {
  if (!row) return null
  const direct = text(row.externalId)
  if (direct) return direct
  const metadata = record(row.metadata)
  if (!metadata) return null
  const wa = text(metadata.waMessageId)
  if (wa) return wa
  const ids = metadata.metaMessageIds
  if (Array.isArray(ids)) {
    for (const id of ids) {
      const found = text(id)
      if (found) return found
    }
  }
  return null
}

/** One line of the quoted message, for the strip over the composer and for the bubble. */
export function quotePreview(body: string | null | undefined, max: number = QUOTE_PREVIEW_MAX): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max - 1).trimEnd()}…`
}

/** What an outbound row keeps about the message it answers. `correction` marks «düzəliş». */
export type StoredQuote = {
  /** The quoted row's id in this CRM — the thread resolves it to the bubble it scrolls to. */
  id: string
  preview: string
  direction: "inbound" | "outbound"
  correction?: true
}

export function storedQuote(metadata: unknown): StoredQuote | null {
  const quote = record(record(metadata)?.replyTo)
  if (!quote) return null
  const id = text(quote.id)
  if (!id) return null
  return {
    id,
    preview: typeof quote.preview === "string" ? quote.preview : "",
    direction: quote.direction === "outbound" ? "outbound" : "inbound",
    ...(quote.correction === true ? { correction: true as const } : {}),
  }
}

/** Set on the message that was corrected: it stays in the thread, struck through. */
export function storedCorrection(metadata: unknown): { at: string; byMessageId: string | null } | null {
  const meta = record(metadata)
  if (!meta) return null
  const at = text(meta.correctedAt)
  if (!at) return null
  return { at, byMessageId: text(meta.correctedById) }
}

/**
 * Set when the CUSTOMER edited their own message and Meta told us (WhatsApp `edit` webhook, a
 * Coexistence number, within 15 minutes). The row carries the new words; this is what they were.
 */
export function storedEdit(metadata: unknown): { at: string; was: string } | null {
  const meta = record(metadata)
  if (!meta) return null
  const at = text(meta.editedAt)
  if (!at) return null
  return { at, was: typeof meta.editedWas === "string" ? meta.editedWas : "" }
}

/** The provider id of the message a customer answered, when their reply quoted one of ours. */
export function storedQuotedExternalId(metadata: unknown): string | null {
  return text(record(metadata)?.replyToExternalId)
}
