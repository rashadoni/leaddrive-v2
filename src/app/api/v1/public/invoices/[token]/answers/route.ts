/**
 * What a customer says on the page of an invoice (src/lib/invoices/answers.ts). The link is the whole credential.
 *
 *   POST   form: kind = paid | later | question, day, text, file (a payment order, with «paid» only)
 *   DELETE takes back «we have paid» or «we will pay»
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { runWithTenant } from "@/lib/rls-context"
import { findInvoiceByViewToken } from "@/lib/payments/kapitalbank/invoice-checkout"
import { readAnswerFile } from "@/lib/invoices/answer-files"
import { giveAnswer, withdrawAnswer } from "@/lib/invoices/answers-store"

type RouteContext = { params: Promise<{ token: string }> }
const LIMIT = { maxRequests: 8, windowMs: 60_000 }
const HEADERS = { "Cache-Control": "no-store" }
const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: HEADERS })
const STATUS: Record<string, number> = { NOT_OPEN: 409, TOO_MANY: 429 }

export async function POST(req: NextRequest, { params }: RouteContext) {
  const { token } = await params
  if (!checkRateLimit(`invoice-answer:${clientIp(req)}:${token.slice(-12)}`, LIMIT)) return refuse("SLOW", 429)
  const found = await findInvoiceByViewToken(token)
  if (!found) return refuse("NOT_FOUND", 404)
  // A body the proxy has cut short is no longer a form.
  const form = await req.formData().catch(() => null)
  if (!form) return refuse("FILE_SIZE", 413)
  const sent = form.get("file")
  try {
    const file = sent instanceof File && sent.name ? await readAnswerFile(sent) : null
    if (typeof file === "string") return refuse(file, file === "FILE_SIZE" ? 413 : 400)
    const outcome = await runWithTenant(found.orgId, () => giveAnswer(found.orgId, found.invoiceId, { kind: form.get("kind"), day: form.get("day"), text: form.get("text") }, file))
    return outcome.ok ? NextResponse.json({ success: true }, { headers: HEADERS }) : refuse(outcome.code, STATUS[outcome.code] ?? 400)
  } catch (error) {
    console.error("[public/invoices] the answer was not kept", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}

export async function DELETE(req: NextRequest, { params }: RouteContext) {
  const { token } = await params
  if (!checkRateLimit(`invoice-answer:${clientIp(req)}:${token.slice(-12)}`, LIMIT)) return refuse("SLOW", 429)
  const found = await findInvoiceByViewToken(token)
  if (!found) return refuse("NOT_FOUND", 404)
  await runWithTenant(found.orgId, () => withdrawAnswer(found.orgId, found.invoiceId))
  return NextResponse.json({ success: true }, { headers: HEADERS })
}
