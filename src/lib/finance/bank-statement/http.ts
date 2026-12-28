/** The answers of the «Bank» routes to a refusal: a code the screen says in the reader's language. */
import { NextResponse } from "next/server"
import { BankError, type BankRefusal } from "./store"
import { StatementReadError } from "./model"

const STATUS: Record<BankRefusal, number> = {
  ACCOUNT_NOT_FOUND: 404, LINE_NOT_FOUND: 404, STATEMENT_NOT_FOUND: 404,
  ACCOUNT_MISMATCH: 400, CURRENCY_MISMATCH: 409, ALREADY_DECIDED: 409, NOT_DECIDED: 409, TARGET_GONE: 409, SUM_DIFFERS: 409,
  ALREADY_LINKED: 409, STATEMENT_DECIDED: 409, SUM_TOO_BIG: 409, INVOICE_IN_BOOKS: 409, BILL_IN_BOOKS: 409, PAYMENT_IN_BOOKS: 409, LINE_IN_BOOKS: 409, UNDO_LATE: 409,
  PARTLY_ANSWERED: 409, SPLIT_MOVED: 409, REST_UNSAID: 409,
}

export function bankRefused(error: unknown): NextResponse {
  if (error instanceof BankError) return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: STATUS[error.code] })
  if (error instanceof StatementReadError) {
    return NextResponse.json({ error: error.code, code: error.code, details: error.details }, { status: error.code === "FILE_TOO_BIG" ? 413 : 400 })
  }
  throw error
}
