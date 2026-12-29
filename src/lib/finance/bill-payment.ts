import { Prisma, type BillPayment } from "@prisma/client"
import { billsInBooks } from "@/lib/invoices/books-link"

/** The bound the request schemas already put on a numeric amount. */
const MAX_AMOUNT = "999999999"

/** Plain decimal notation only: no sign, no exponent, no thousands separator. */
const PLAIN_DECIMAL = /^\d+(\.\d+)?$/

export class InvalidMoneyAmountError extends Error {}

/**
 * A money amount from a request body, as an exact decimal.
 *
 * The finance routes used `parseFloat(String(amount))`. That read "12abc" as
 * 12, let "-500" through (the schemas bounded numbers, not strings), and turned
 * "abc" into NaN, which reached Prisma and came back as a 500. Worse than any
 * of those, it put every sum through IEEE-754 on its way into NUMERIC(18,4)
 * columns that were migrated to Decimal precisely to stop that.
 *
 * Four decimal places because that is the scale of the columns: a fifth digit
 * would be rounded away by Postgres without anyone being told.
 */
export function parseMoneyAmount(
  value: string | number,
  options: { allowZero?: boolean } = {},
): Prisma.Decimal {
  if (typeof value === "string" && !PLAIN_DECIMAL.test(value.trim())) {
    throw new InvalidMoneyAmountError("amount must be a decimal number")
  }
  let amount: Prisma.Decimal
  try {
    amount = new Prisma.Decimal(typeof value === "string" ? value.trim() : value)
  } catch {
    throw new InvalidMoneyAmountError("amount must be a decimal number")
  }
  if (!amount.isFinite()) throw new InvalidMoneyAmountError("amount must be a decimal number")
  if (options.allowZero ? amount.lt(0) : amount.lte(0)) {
    throw new InvalidMoneyAmountError(
      options.allowZero ? "amount must not be negative" : "amount must be greater than zero",
    )
  }
  if (amount.gt(MAX_AMOUNT)) throw new InvalidMoneyAmountError(`amount must be at most ${MAX_AMOUNT}`)
  if (amount.decimalPlaces() > 4) {
    throw new InvalidMoneyAmountError("amount supports at most 4 decimal places")
  }
  return amount
}

export class BillNotFoundError extends Error {
  constructor() {
    super("Bill not found")
  }
}

/** Why a payment on a supplier's bill is not taken. Said in words by the screen (`finance.payRefused`). */
export type BillPaymentRefusal =
  | "BILL_PAID"
  | "BILL_CANCELLED"
  /** More than is left on the bill: `details.left`. */
  | "OVER_BALANCE"
  /** `details.currency` — the bill's own. */
  | "CURRENCY_DIFFERS"
  /** A payment order for this money is on its way: `details.orderNumber`. */
  | "ORDER_WAITS"
  /** The payment was made by an order and is taken back with it. */
  | "PAYMENT_OF_ORDER"
  /** Somebody must agree to this sum first (src/lib/finance/pay/board.ts). */
  | "NEEDS_APPROVAL"
  | "ACCOUNT_NOT_FOUND"
  /** The account keeps another currency: `details.currency` — the bill's. */
  | "ACCOUNT_CURRENCY"
  /** Its debt is kept in «Бухгалтерия» — a receipt there was made from it — and it is paid there: `details.number`. */
  | "BILL_IN_BOOKS"
  /** It does not agree with the supplier order it is for, and nobody has said why it may be paid (order-bills.ts). */
  | "ORDER_MISMATCH"

export class BillPaymentRefused extends Error {
  constructor(readonly code: BillPaymentRefusal, readonly details: Record<string, unknown> = {}) {
    super(code)
  }
}

export interface BillPaymentInput {
  organizationId: string
  billId: string
  amount: Prisma.Decimal
  /** Null: the bill's own. A bill in dollars paid from the Payables tab used to be recorded in the host's default. */
  currency: string | null
  paymentMethod: string
  paymentDate: Date
  reference: string | null
  notes: string | null
  /** The person recording the payment; null only for a caller with no user behind it. */
  createdBy: string | null
  /** From which of our accounts; nothing — nobody said, or cash. */
  bankAccountId?: string | null
}

export interface AppliedBillPayment {
  payment: BillPayment
  bill: {
    id: string
    billNumber: string
    vendorName: string
    vendorId: string | null
    category: string | null
  }
  /** What is still owed on the bill after this payment. */
  balanceDue: Prisma.Decimal
}

/** The bill with its row locked and what is still to be paid on it; a closed one is refused. NO KEY: see bill-store.ts. */
export async function payableBill(tx: Prisma.TransactionClient, organizationId: string, billId: string) {
  await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${billId} AND "organizationId" = ${organizationId} FOR NO KEY UPDATE`
  const row = await tx.bill.findFirst({
    where: { id: billId, organizationId },
    select: { id: true, billNumber: true, vendorName: true, vendorId: true, category: true, currency: true, status: true, totalAmount: true, paidAmount: true },
  })
  if (!row) throw new BillNotFoundError()
  const { status, totalAmount, paidAmount, ...bill } = row
  if (status === "cancelled") throw new BillPaymentRefused("BILL_CANCELLED")
  const left = new Prisma.Decimal(String(totalAmount)).minus(String(paidAmount))
  if (status === "paid" || left.lte(0)) throw new BillPaymentRefused("BILL_PAID")
  const books = (await billsInBooks(organizationId, [billId], tx)).get(billId)
  if (books) throw new BillPaymentRefused("BILL_IN_BOOKS", { number: books.number })
  return { ...bill, left }
}

/**
 * Record one payment against a vendor bill and bring the bill's totals up to
 * date. Must be called inside a transaction: the payment row and the bill it
 * pays either both change or neither does.
 *
 * The bill's row is locked first and held until the transaction ends. Two
 * payments recorded at the same moment used to read the same `paidAmount` and
 * each write back its own sum, so one of them vanished from the total; and
 * until 2026-12-27 nobody asked what was left, so a bill could be paid twice —
 * by its order and by hand. What is more than the balance, in another currency
 * or on a closed bill is refused here, whoever pays: the button, an order or a
 * statement's line.
 */
export async function applyBillPayment(
  tx: Prisma.TransactionClient,
  input: BillPaymentInput,
): Promise<AppliedBillPayment> {
  const { left, ...bill } = await payableBill(tx, input.organizationId, input.billId)
  if (input.currency && input.currency !== bill.currency) throw new BillPaymentRefused("CURRENCY_DIFFERS", { currency: bill.currency })
  if (input.amount.gt(left)) throw new BillPaymentRefused("OVER_BALANCE", { left: left.toNumber(), currency: bill.currency })
  if (input.bankAccountId) {
    const account = await tx.bankAccount.findFirst({ where: { id: input.bankAccountId, organizationId: input.organizationId }, select: { currency: true } })
    if (!account) throw new BillPaymentRefused("ACCOUNT_NOT_FOUND")
    if (account.currency.toUpperCase() !== bill.currency.toUpperCase()) throw new BillPaymentRefused("ACCOUNT_CURRENCY", { currency: bill.currency })
  }

  const payment = await tx.billPayment.create({
    data: {
      organizationId: input.organizationId,
      billId: bill.id,
      amount: input.amount,
      currency: input.currency ?? bill.currency,
      paymentMethod: input.paymentMethod,
      paymentDate: input.paymentDate,
      reference: input.reference,
      notes: input.notes,
      createdBy: input.createdBy,
      ...(input.bankAccountId ? { bankAccountId: input.bankAccountId } : {}),
    },
  })

  const raised = await tx.bill.update({
    where: { id: bill.id, organizationId: input.organizationId },
    data: { paidAmount: { increment: input.amount } },
    select: { totalAmount: true, paidAmount: true, status: true },
  })
  const paid = new Prisma.Decimal(String(raised.paidAmount))
  const remaining = new Prisma.Decimal(String(raised.totalAmount)).minus(paid)
  const balanceDue = remaining.lt(0) ? new Prisma.Decimal(0) : remaining
  const settled = balanceDue.lte(0)

  await tx.bill.update({
    where: { id: bill.id, organizationId: input.organizationId },
    data: {
      balanceDue,
      status: settled ? "paid" : paid.gt(0) ? "partially_paid" : raised.status,
      ...(settled ? { paidAt: new Date() } : {}),
    },
  })

  return { payment, bill, balanceDue }
}
