/**
 * The manager answers a question the customer asked on the quote's page (owner 2026-12-11: «первый вариант»).
 *
 *   POST /api/v1/quotes/[id]/answers — { questionId, text, locale? }. The answer stands under the question on
 *        `/q/<token>`; the customer gets a letter at the address the quote was e-mailed to, or — the quote went by
 *        the manager's own WhatsApp — the answer carries a ready wa.me message for the manager to send.
 *
 * Auth: `offers` write, as sending the quote. Rules and refusals: `answerQuoteQuestion` in src/lib/cpq/client-link.ts.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answerQuoteQuestion, QUOTE_ANSWER_MAX } from "@/lib/cpq/client-link"

const answerSchema = z.object({
  questionId: z.string().min(1).max(64),
  text: z.string().max(QUOTE_ANSWER_MAX),
  /** The letter's language; without it, the organization's. */
  locale: z.enum(["az", "ru", "en"]).optional(),
})

const STATUS_OF: Record<string, number> = { NOT_FOUND: 404, TEXT_REQUIRED: 400, ALREADY_ANSWERED: 409 }

export const POST = withRlsAuth("offers", "write", async (req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = answerSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", code: "VALIDATION" }, { status: 400 })
  // The page says who answered: an API key is nobody.
  if (!userId) return NextResponse.json({ error: "A signed-in person answers the customer", code: "SENDER_REQUIRED" }, { status: 403 })
  try {
    const result = await answerQuoteQuestion({ orgId, userId, quoteId: id, ...parsed.data })
    if (!result.ok) return NextResponse.json({ success: false, code: result.code }, { status: STATUS_OF[result.code] ?? 400 })
    return NextResponse.json({ success: true, data: { link: result.link, emailedTo: result.emailedTo, emailFailed: result.emailFailed, whatsappUrl: result.whatsappUrl } })
  } catch (error) {
    console.error("[quotes/:id/answers] POST error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
