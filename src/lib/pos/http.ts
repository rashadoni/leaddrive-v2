import { NextResponse } from "next/server"
import { checkPermission, type Role } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"
import { POS_ANY_RECEIPT_ACTION } from "./sale"

/** The cash desk's answers: `{ success, data }`, and a refusal that names itself by `code`. */
export const posOk = (data: unknown, status = 200) => NextResponse.json({ success: true, data }, { status, headers: { "cache-control": "no-store" } })
export const posRefuse = (code: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, code, ...extra }, { status, headers: { "cache-control": "no-store" } })

/** Takes a return of any receipt and sees every cashier's shift: whoever may delete at the cash desk. */
export function answersForDesk(role: string): boolean {
  return checkPermission(role as Role, "pos", POS_ANY_RECEIPT_ACTION)
}

/** The customer and their points stand at the till only where the company has loyalty and this person works its till. */
export async function loyaltyAtTheTill(auth: { orgId: string; role: string; hiddenModules?: string[] }): Promise<boolean> {
  return mayOperateTill(auth.role) && (await readerHasModule(auth, "loyalty"))
}

export async function bodyOf(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null)
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
}
