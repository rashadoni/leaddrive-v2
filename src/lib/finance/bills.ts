/**
 * What a supplier's bill may be and what it may become — read by the form and by the server (bill-store.ts). No
 * database and no React here. Owner 2026-12-14, «Да, начни»: correct a bill already entered, say its currency, choose
 * the supplier from the list, attach the bill itself.
 */
import { CURRENCY_SYMBOLS } from "@/lib/currency"

export const BILL_CURRENCIES = Object.keys(CURRENCY_SYMBOLS)

/** The statuses a person sets. The others follow from the money and the due day (`billStatus`). */
export const BILL_STATUS_WORDS = ["draft", "pending", "cancelled"] as const

export interface BillState {
  status: string
  total: number
  paid: number
  dueDate: Date | null
}

/**
 * What a bill's status is once it has been changed. A draft and a cancelled bill stay what a person called them, and
 * so does one marked «paid» with no payment recorded: nobody knows more about it. `today` is the organization's day
 * (lib/finance/today) — the due day itself is in time.
 */
export function billStatus({ status, total, paid, dueDate }: BillState, today: Date): string {
  if (status === "draft" || status === "cancelled") return status
  if (status === "paid" && paid <= 0) return status
  if (paid > 0 && paid >= total) return "paid"
  if (dueDate && Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate()) < today.getTime()) return "overdue"
  return paid > 0 ? "partially_paid" : "pending"
}

export type BillRefusal =
  | "NOT_FOUND"
  /** The supplier already has a bill with this number this year. */
  | "NUMBER_TAKEN"
  /** Payments are recorded in the bill's currency: another one would make them a sum of something else. */
  | "CURRENCY_HAS_PAYMENTS"
  /** Less than what was already paid. */
  | "TOTAL_BELOW_PAID"
  /** Money is recorded on it: a cancelled bill would take it out of the debts and keep it among the payments. */
  | "HAS_PAYMENTS"
  | "SUPPLIER_NOT_FOUND"
  | "AMOUNT_INVALID"
  | "DATE_INVALID"

/** Which field of the form a refusal is about. */
export const REFUSED_FIELD: Partial<Record<BillRefusal, "billNumber" | "currency" | "totalAmount" | "vendor" | "dueDate">> = {
  NUMBER_TAKEN: "billNumber",
  CURRENCY_HAS_PAYMENTS: "currency",
  TOTAL_BELOW_PAID: "totalAmount",
  AMOUNT_INVALID: "totalAmount",
  SUPPLIER_NOT_FOUND: "vendor",
  DATE_INVALID: "dueDate",
}

// ─── The bill itself, as the supplier sent it ────────────────────────────────

export const BILL_FILES_MAX = 10
/** The Next proxy cuts a request body at 10 MB, and the form around the file needs a little of it. */
export const BILL_FILE_MAX_BYTES = 9 * 1024 * 1024

const BILL_FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
export const BILL_FILE_ACCEPT = Object.keys(BILL_FILE_TYPES).map((ext) => `.${ext}`).join(",")

export function billFileType(name: string): { extension: string; mimeType: string } | null {
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : ""
  const mimeType = BILL_FILE_TYPES[extension]
  return mimeType ? { extension, mimeType } : null
}

export type BillFileRefusal = "FILE_TYPE" | "FILE_TOO_BIG" | "FILE_EMPTY" | "FILE_CONTENT" | "TOO_MANY_FILES"

/** What can be said of a file before a byte leaves the computer. */
export function billFileRefusal(file: { name: string; size: number }): BillFileRefusal | null {
  if (!billFileType(file.name)) return "FILE_TYPE"
  if (file.size <= 0) return "FILE_EMPTY"
  return file.size > BILL_FILE_MAX_BYTES ? "FILE_TOO_BIG" : null
}
