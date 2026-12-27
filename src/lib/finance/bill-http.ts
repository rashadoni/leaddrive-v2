/** What the routes of supplier bills share: the request's shape, the answers to a refusal and the bill as the screen gets it. */
import { NextResponse } from "next/server"
import { z } from "zod"
import { normalizeBillPaymentRow, normalizeBillRow } from "@/lib/prisma-decimal"
import { BILL_CURRENCIES, BILL_STATUS_WORDS, type BillRefusal } from "@/lib/finance/bills"
import { BillNotFoundError, BillPaymentRefused } from "@/lib/finance/bill-payment"
import { BillError } from "@/lib/finance/bill-store"

const text = (max: number) => z.string().trim().min(1).max(max)
const blankable = (max: number) => z.string().trim().max(max).nullish()
const money = z.union([z.string().min(1).max(64), z.number()])

export const newBillSchema = z.object({
  billNumber: text(50),
  vendorName: text(200),
  vendorId: z.string().max(100).nullish(),
  title: text(300),
  totalAmount: money,
  currency: z.string().trim().toUpperCase().refine((code) => BILL_CURRENCIES.includes(code)).optional(),
  issueDate: z.string().max(50).optional(),
  dueDate: blankable(50),
  category: blankable(100),
  notes: blankable(2000),
  /** A bill read from a file is kept as a draft: it is no debt until the person takes it into work. */
  status: z.enum(["draft", "pending"]).optional(),
})

export const billChangesSchema = newBillSchema.partial().extend({ status: z.enum(BILL_STATUS_WORDS).optional() })

/** Beside the bill: what was paid on it, its supplier's card and its files. */
export const BILL_INCLUDE = {
  payments: { orderBy: { paymentDate: "desc" } },
  vendor: { select: { id: true, name: true } },
  files: { select: { id: true, fileName: true, fileSize: true, mimeType: true }, orderBy: { createdAt: "asc" } },
} as const

type BillRow = Parameters<typeof normalizeBillRow>[0] & { payments: Array<Parameters<typeof normalizeBillPaymentRow>[0]> }
export const billView = <T extends BillRow>(bill: T) => ({ ...normalizeBillRow(bill), payments: bill.payments.map((payment) => normalizeBillPaymentRow(payment)) })

const STATUS: Record<BillRefusal, number> = {
  NOT_FOUND: 404, NUMBER_TAKEN: 409, CURRENCY_HAS_PAYMENTS: 409, TOTAL_BELOW_PAID: 409, HAS_PAYMENTS: 409,
  SUPPLIER_NOT_FOUND: 400, AMOUNT_INVALID: 400, DATE_INVALID: 400,
}

/** A refusal as an answer; anything else goes on. */
export function billRefused(error: unknown): NextResponse {
  if (error instanceof BillNotFoundError) return NextResponse.json({ error: "Not found", code: "BILL_NOT_FOUND" }, { status: 404 })
  if (error instanceof BillPaymentRefused) return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: 409 })
  if (error instanceof BillError) {
    return NextResponse.json({ error: error.code === "NOT_FOUND" ? "Not found" : error.message, code: error.code, details: error.details }, { status: STATUS[error.code] })
  }
  throw error
}
