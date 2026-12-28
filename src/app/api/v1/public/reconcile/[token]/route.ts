/**
 * The act of reconciliation a customer opens from its link (`/portal/act/<token>`). The link is the whole credential.
 *
 *   GET   what was invoiced and paid in the period and what is left
 *   POST  form: kind = yes | payment | invoice | balance, name, amount, invoice, file (a payment order, with «payment» only)
 */
import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { readAnswerFile } from "@/lib/invoices/answer-files"
import { answerAct, findAct, publicActView } from "@/lib/invoices/reconcile/acts"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { runWithTenant } from "@/lib/rls-context"

type RouteContext = { params: Promise<{ token: string }> }
const LIMIT = { maxRequests: 8, windowMs: 60_000 }
const HEADERS = { "Cache-Control": "no-store" }
const refuse = (code: string, status: number) => NextResponse.json({ success: false, code }, { status, headers: HEADERS })

export async function GET(_req: NextRequest, { params }: RouteContext) {
  const found = await findAct((await params).token)
  if (!found) return refuse("NOT_FOUND", 404)
  try {
    // Somebody of the CRM looking at the page is not the customer who opened it.
    const staff = await auth().then((session) => !!session?.user, () => false)
    const view = await runWithTenant(found.orgId, () => publicActView(found.orgId, found.id, !staff))
    return view ? NextResponse.json({ success: true, data: view }, { headers: HEADERS }) : refuse("NOT_FOUND", 404)
  } catch (error) {
    console.error("[public/reconcile] view failed", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const { token } = await params
  if (!checkRateLimit(`act-answer:${clientIp(req)}:${token.slice(-12)}`, LIMIT)) return refuse("SLOW", 429)
  const found = await findAct(token)
  if (!found) return refuse("NOT_FOUND", 404)
  // A body the proxy has cut short is no longer a form.
  const form = await req.formData().catch(() => null)
  if (!form) return refuse("FILE_SIZE", 413)
  const sent = form.get("file"), amount = form.get("amount")
  try {
    const file = sent instanceof File && sent.name ? await readAnswerFile(sent) : null
    if (typeof file === "string") return refuse(file, file === "FILE_SIZE" ? 413 : 400)
    const said = { kind: form.get("kind"), name: form.get("name"), invoice: form.get("invoice"), amount: typeof amount === "string" && amount !== "" ? Number(amount) : undefined }
    const outcome = await runWithTenant(found.orgId, () => answerAct(found.orgId, found.id, said, file))
    return outcome.ok ? NextResponse.json({ success: true }, { headers: HEADERS }) : refuse(outcome.code, outcome.code === "NOT_OPEN" ? 409 : 400)
  } catch (error) {
    console.error("[public/reconcile] the answer was not kept", error instanceof Error ? error.name : typeof error)
    return refuse("FAILED", 500)
  }
}
