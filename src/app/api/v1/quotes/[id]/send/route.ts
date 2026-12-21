/**
 * The quote goes to its customer (owner 2026-12-06, mock «КП клиенту по ссылке» — «Давай»).
 *
 *   GET  /api/v1/quotes/[id]/send — what the send panel opens with: the customer's link, the deal's
 *        contact (only for a reader who may see contacts), and the letter's words in the language the
 *        organization writes to customers.
 *   POST /api/v1/quotes/[id]/send — { channel: "email" | "whatsapp" | "link", to?, subject?, message?,
 *        attachPdf? }. A letter is sent from here; WhatsApp and «only the link» are sent by the manager
 *        themself, so the answer carries the link (and the wa.me address) and the quote is marked «sent».
 *
 * Auth: `offers` — read for the form, write to send; the same scope as the quote's own routes.
 * Rules and refusals: src/lib/cpq/client-link.ts.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { clientLocaleOf, quoteSendForm, sendQuoteToClient } from "@/lib/cpq/client-link"

const sendSchema = z.object({
  channel: z.enum(["email", "whatsapp", "link"]),
  to: z.string().max(254).nullable().optional(),
  subject: z.string().max(200).nullable().optional(),
  message: z.string().max(4000).nullable().optional(),
  attachPdf: z.boolean().optional(),
  /** The letter's language, picked in the panel (owner 2026-12-11); without it, the organization's. */
  locale: z.enum(["az", "ru", "en"]).optional(),
  /** A quote without a deal: the customer's open deal to tie it to (owner 2026-12-14). */
  dealId: z.string().min(1).max(50).nullable().optional(),
})

/** The deals this person sees in the deals list; null — their role reads none. */
async function dealScopeOf(orgId: string, userId: string | null | undefined, role: Role): Promise<Record<string, unknown> | null> {
  if (!checkPermission(role, "deals", "read", orgRoleAccess(orgId))) return null
  return applyRecordFilter(orgId, userId ?? "", role, "deal", { organizationId: orgId })
}

const STATUS_OF: Record<string, number> = {
  NOT_FOUND: 404,
  QUOTE_ANSWERED: 409,
  QUOTE_EXPIRED: 409,
  QUOTE_SUPERSEDED: 409,
  QUOTE_EMPTY: 422,
  DEAL_NOT_FOUND: 422,
  EMAIL_INVALID: 422,
  PHONE_INVALID: 422,
  EMAIL_FAILED: 502,
}

export const GET = withRlsAuth("offers", "read", async (req, { orgId, userId, role }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const locale = clientLocaleOf(new URL(req.url).searchParams.get("lang"))
    const form = await quoteSendForm({ orgId, quoteId: id, locale, dealScope: await dealScopeOf(orgId, userId, role), mayReadContacts: checkPermission(role, "contacts", "read", orgRoleAccess(orgId)) })
    if (!form) return NextResponse.json({ error: "Quote not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: form })
  } catch (error) {
    console.error("[quotes/:id/send] GET error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("offers", "write", async (req, { orgId, userId, role }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = sendSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", code: "VALIDATION" }, { status: 400 })
  // The letter says who it is from, and the history says who sent it: an API key is nobody.
  if (!userId) return NextResponse.json({ error: "A signed-in person sends a quote", code: "SENDER_REQUIRED" }, { status: 403 })
  try {
    const result = await sendQuoteToClient({ orgId, userId, quoteId: id, ...parsed.data, dealScope: parsed.data.dealId ? await dealScopeOf(orgId, userId, role) : null })
    if (!result.ok) return NextResponse.json({ error: result.code, code: result.code, detail: result.detail }, { status: STATUS_OF[result.code] ?? 400 })
    return NextResponse.json({ success: true, data: { link: result.link, whatsappUrl: result.whatsappUrl, deal: result.deal } })
  } catch (error) {
    console.error("[quotes/:id/send] POST error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
