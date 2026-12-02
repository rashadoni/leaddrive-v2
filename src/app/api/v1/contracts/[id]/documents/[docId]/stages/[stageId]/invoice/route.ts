/**
 * POST /api/v1/contracts/:id/documents/:docId/stages/:stageId/invoice — a draft invoice for one
 * share of a price protocol's payment schedule (owner 2026-12-02, «Протокол и оплаты»;
 * src/lib/clm/contract-billing.ts `invoiceStage`). For a share paid «after an event» the press
 * also says the event happened.
 *
 * Needs contracts:write and invoices:write, as «Выставить счёт» does. Refusals (409): the contract
 * is not in force, the protocol is not signed, the share already has an invoice, the share waits
 * for a signed acceptance act.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { getMobileAuth } from "@/lib/mobile-auth"
import { invoiceStage } from "@/lib/clm/contract-billing"

type Params = { params: Promise<{ id: string; docId: string; stageId: string }> }

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId, role }, { params }: Params) => {
  const { id: contractId, docId, stageId } = await params
  // A finance action: never from the field app's token (see create-invoice).
  if (getMobileAuth(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  if (!checkPermission(role, "invoices", "write")) {
    return NextResponse.json({ error: "No right to make invoices", code: "INVOICES_WRITE_DENIED" }, { status: 403 })
  }
  try {
    const result = await invoiceStage(orgId, { contractId, documentId: docId, stageId, userId: userId ?? null })
    if (!result.ok) {
      return NextResponse.json({ error: result.code, code: result.code }, { status: result.code === "NOT_FOUND" ? 404 : 409 })
    }
    return NextResponse.json({ success: true, data: { invoice: result.invoice, amount: result.amount } }, { status: 201 })
  } catch (e) {
    console.error("[contracts/:id/documents/:docId/stages/:stageId/invoice POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
