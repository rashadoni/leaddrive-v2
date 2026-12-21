/** What every «ƏDV» route shares: the organization's own switch, and a refusal as a code the screen says in the reader's language. */
import { NextResponse } from "next/server"
import type { z } from "zod"
import { VatError, vatEnabled, type VatRefusal } from "./store"

const NOT_FOUND: ReadonlySet<VatRefusal> = new Set(["VAT_OFF", "INVOICE_NOT_FOUND", "LINE_NOT_FOUND", "PAYMENT_NOT_FOUND", "RECEIPT_NOT_FOUND", "NOT_SENT"])

export async function vatRoute(orgId: string, run: () => Promise<Response>): Promise<Response> {
  try {
    if (!(await vatEnabled(orgId))) throw new VatError("VAT_OFF")
    return await run()
  } catch (error) {
    if (error instanceof VatError) return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: NOT_FOUND.has(error.code) ? 404 : 409 })
    throw error
  }
}

export async function bodyOf<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T> | Response> {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  return parsed.success ? parsed.data : NextResponse.json({ error: "INVALID", code: "INVALID", details: parsed.error.flatten() }, { status: 400 })
}
