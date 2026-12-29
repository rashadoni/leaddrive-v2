import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { writeDocument } from "@/lib/erp/documents-store"
import { mayWriteKind, rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"
import { badRequest, notFound, readJsonBody } from "@/lib/procurement/access"
import { draftOfOrder, readReceiving, tieReceipt } from "@/lib/procurement/stock-receipt"

/**
 * The goods of an order onto the warehouse: GET — what is still due and which item each line is, POST — a draft of «Поступление»
 * with them. Nothing moves until a person posts it in «Склад»; then the order is marked by itself (lib/procurement/stock-receipt.ts).
 */
type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth("procurement", "read", async (_req, auth, { params }: Ctx) => {
  if (!(await readerHasModule(auth, "warehouse"))) return refuse("WAREHOUSE_OFF", 403)
  const receiving = await readReceiving(auth.orgId, (await params).id)
  return receiving ? NextResponse.json({ success: true, data: { ...receiving, mayWrite: mayWriteKind(rightsOf(auth), "receipt") } }) : notFound()
})

const schema = z.object({
  warehouseId: z.string().min(1).max(64), legalEntityId: z.string().min(1).max(64),
  lines: z.array(z.object({ orderItemId: z.string().min(1).max(64), itemId: z.string().min(1).max(64), quantity: z.number().positive().max(999_999_999) }).strict()).min(1).max(200),
}).strict()

export const POST = withRlsAuth("procurement", "read", async (req, auth, { params }: Ctx) => {
  const { orgId, userId } = auth
  if (auth.principalType !== "session" || !userId) return refuse("SESSION_REQUIRED", 403)
  // It is a document of the warehouse: whoever keeps the stock writes it.
  if (!(await readerHasModule(auth, "warehouse")) || !mayWriteKind(rightsOf(auth), "receipt")) return refuse("WAREHOUSE_OFF", 403)
  const read = await readJsonBody(req)
  if (!read.ok) return read.response
  const parsed = schema.safeParse(read.body)
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid input")
  const { id } = await params
  const { lines, warehouseId, legalEntityId } = parsed.data
  if (new Set(lines.map((line) => line.orderItemId)).size !== lines.length) return badRequest("A line is listed twice", "DUPLICATE_LINE")
  return answer(async () => {
    const draft = await draftOfOrder(orgId, id, lines)
    if (!draft.ok) return refuse(draft.code, draft.code === "NOT_FOUND" ? 404 : 409)
    // The prices of a supplier order hold the VAT.
    const card = await writeDocument(orgId, userId, "receipt", { legalEntityId, warehouseId, counterpartyId: draft.supplierId, priceMode: "in_sum", comment: draft.comment, lines: draft.lines })
    await tieReceipt(orgId, id, card.id, userId, lines)
    return NextResponse.json({ success: true, data: { id: card.id, href: `${DOCUMENT_PAGES.receipt}/${card.id}` } }, { status: 201 })
  })
})
