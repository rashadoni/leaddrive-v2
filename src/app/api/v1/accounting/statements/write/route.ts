import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { MONEY_OPERATIONS, type MoneyOperation } from "@/lib/erp/money-documents"
import { paymentLineSchema, VAT_KINDS } from "@/lib/erp/payments"
import { writeLines } from "@/lib/erp/statement-store"

const id = z.string().trim().min(1).max(64)
const operations = [...MONEY_OPERATIONS.bank_in, ...MONEY_OPERATIONS.bank_out] as [MoneyOperation, ...MoneyOperation[]]
const schema = z.object({
  lines: z.array(z.object({
    lineId: id, operation: z.enum(operations), counterpartyId: id.nullable().optional(), otherBankAccountId: id.nullable().optional(), vatKind: z.enum(VAT_KINDS).nullable().optional(), vatDue: z.boolean().optional(),
    lines: z.array(paymentLineSchema.pick({ contractId: true, amount: true, repay: true, settlementDocumentId: true })).max(100).optional(),
  }).strict()).min(1).max(200),
}).strict()

/** «Записать» (rule D-37g): what a person confirmed becomes payments; a line that is refused is named and does not hold the others. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ results: await writeLines(orgId, userId, parsed.data.lines) })
}))
