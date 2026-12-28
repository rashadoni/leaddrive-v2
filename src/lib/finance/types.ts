import type { PartKind, RestWord, SplitWhy } from "@/lib/finance/bank-statement/split"
// Finance module types

/** What the other side has paid ahead and nothing has used yet, the oldest first (lib/finance/bank-statement/split-store.ts). */
export interface AdvanceSeen { total: number; currency: string; parts: { id: string; amount: number; on: string }[] }

export interface AgingBucket {
  label: string
  amount: number
  count: number
}

export interface FinanceAlert {
  id: string
  type: "overdue_invoice" | "upcoming_payment"
  severity: "warning" | "critical" | "info"
  /** English fallback string; UI prefers `messageKey` + `params` via next-intl. */
  message: string
  /** What the alert is of, for a reader that has its own words. */
  messageKey?: string
  /** Interpolation values (counts + pre-formatted currency strings) for `messageKey`. */
  params?: Record<string, string | number>
  link?: string
}

export interface MonthlyTrend {
  month: number
  year: number
  received: number
  paid: number
  net: number
  /** The sales forecast of the month, drawn beside the money; null without one. */
  plan: number | null
}

export interface ExpenseBreakdown {
  category: string
  /** When true, `category` is the generic "Other" overflow bucket — the UI renders a localized label instead of the raw string. */
  isOther?: boolean
  amount: number
  pct: number
  color: string
}

/** Money known from a document marked «paid» with no payment recorded: how much of a figure has no known day. */
export interface UndatedMoney {
  amount: number
  count: number
}

/** The overview in one currency; what each figure counts is written in lib/finance/overview. */
export interface CashOnAccounts {
  /** Null — no statement says it yet. */
  amount: number | null
  on: string | null
  accounts: Array<{ account: string; amount: number; on: string | null }>
  /** Accounts in this currency without a statement: named, never counted as zero. */
  unknown: string[]
}

export interface FinanceDashboardData {
  currency: string
  /** Every currency the organization has figures in, the shown one among them. */
  currencies: string[]
  kpis: {
    received: { plan: number | null; fact: number; variance: number | null; variancePct: number | null }
    paid: { fact: number }
    net: { fact: number }
    arTotal: { amount: number; overdueAmount: number; overdueCount: number }
    apTotal: { amount: number; overdueAmount: number; overdueCount: number }
  }
  undated: { received: UndatedMoney; paid: UndatedMoney }
  /** Money on the accounts in this currency, as the banks' latest statements say; null — no account in it. */
  cash: CashOnAccounts | null
  trend: MonthlyTrend[]
  expenseBreakdown: ExpenseBreakdown[]
  arAging: AgingBucket[]
  alerts: FinanceAlert[]
  year: number
  dateFrom?: string | null
  dateTo?: string | null
}

// Bill (A/P) types
export interface Bill {
  id: string
  billNumber: string
  vendorName: string
  vendorId?: string | null
  title: string
  status: string
  totalAmount: number
  paidAmount: number
  balanceDue: number
  currency: string
  issueDate: string
  dueDate?: string | null
  paidAt?: string | null
  category?: string | null
  notes?: string | null
  createdAt: string
  payments?: BillPayment[]
  files?: BillFile[]
}

export interface BillPayment {
  id: string
  billId: string
  amount: number
  currency: string
  paymentMethod: string
  paymentDate: string
  reference?: string | null
  notes?: string | null
}

/** The bill as the supplier sent it: `/api/finance/payables/<bill>/files/<id>`. */
export interface BillFile {
  id: string
  fileName: string
  fileSize: number
  mimeType: string
}

/** What the form sends: everything for a new bill, only what was changed for one being corrected. */
export interface BillInput {
  billNumber: string
  vendorName: string
  vendorId: string | null
  title: string
  /** As a decimal number; the server keeps it exact. */
  totalAmount: number
  currency: string
  issueDate: string
  dueDate: string | null
  category: string | null
  notes: string | null
  /** A bill read from a file is kept as a draft until the person takes it into work. */
  status?: "draft" | "pending"
}

export interface UpdateBillInput extends Partial<Omit<BillInput, "status">> {
  status?: string
}

// Fund types
export interface Fund {
  id: string
  name: string
  description?: string | null
  targetAmount?: number | null
  targetAmountExact?: string | null
  currentBalance: number
  currentBalanceExact?: string
  /** Which number currentBalance is: see src/lib/finance/fund-balance-source.ts. */
  balanceSource?: "kafka" | "kafka-catching-up" | "crm"
  currency: string
  color?: string | null
  isActive: boolean
  createdAt: string
  transactions?: FundTransaction[]
  rules?: FundRule[]
}

export interface FundTransaction {
  id: string
  fundId: string
  type: string
  amount: number
  amountExact?: string
  description?: string | null
  relatedType?: string | null
  relatedId?: string | null
  createdAt: string
}

export interface FundTransactionMutationResult extends FundTransaction {
  balance: number
  balanceExact: string
  eventId: string
  aggregateVersion: number
}

export interface FundRule {
  id: string
  fundId: string
  name: string
  triggerType: string
  /** A share: 0.1 is 10%. */
  percentage?: number | null
  fixedAmount?: number | null
  isActive: boolean
  /** Can it run at all (src/lib/finance/fund-rules.ts): an old «when an invoice is paid» rule never said how much. */
  runs?: boolean
  legacy?: boolean
  /** A monthly rule's first 1st, YYYY-MM-DD. */
  startsOn?: string | null
  /** What it has put in so far. */
  deposits?: { count: number; total: number; lastAt: string; lastAmount: number } | null
}

export interface CreateFundInput {
  name: string
  description?: string
  targetAmount?: string | number
  currency?: string
  color?: string
  /** Stable across transport retries; regenerate only after success or edits. */
  idempotencyKey: string
}

export interface CreateFundTransactionInput {
  fundId: string
  type: string
  amount: string | number
  description?: string
  /** Stable across transport retries; regenerate only after success or edits. */
  idempotencyKey: string
}

export interface CreateFundRuleInput {
  fundId: string
  name: string
  triggerType: string
  percentage?: number
  fixedAmount?: number
}

// Receivables types
export interface ReceivablesData {
  currency: string
  currencies: string[]
  total: number
  overdueTotal: number
  overdueCount: number
  aging: AgingBucket[]
  topDebtors: { companyName: string; companyId: string; amount: number; overdueAmount: number; invoiceCount: number }[]
  overdueInvoices: { id: string; invoiceNumber: string; companyName: string; totalAmount: number; balanceDue: number; dueDate: string; daysOverdue: number }[]
}

// Payables stats
export interface PayablesStats {
  currency: string
  currencies: string[]
  total: number
  overdueTotal: number
  overdueCount: number
  aging: AgingBucket[]
  topVendors: { vendorName: string; vendorId?: string; amount: number; billCount: number }[]
}

// Payment Order types
export type PaymentOrderStatus = "draft" | "pending_approval" | "approved" | "executed" | "rejected" | "cancelled"

export interface PaymentOrder {
  id: string
  orderNumber: string
  counterpartyName: string
  counterpartyId?: string | null
  billId?: string | null
  bankAccountId?: string | null
  amount: number
  currency: string
  purpose: string
  paymentMethod: string
  bankDetails?: string | null
  status: PaymentOrderStatus
  createdBy?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  executedAt?: string | null
  rejectedAt?: string | null
  rejectionReason?: string | null
  createdAt: string
  updatedAt: string
}

export interface CreatePaymentOrderInput {
  counterpartyName: string
  amount: number
  purpose: string
  counterpartyId?: string
  billId?: string
  bankAccountId?: string
  currency?: string
  paymentMethod?: string
  bankDetails?: string
}

/** null empties the field: a bill or an account untied from the order. */
export type UpdatePaymentOrderInput = Partial<Omit<CreatePaymentOrderInput, "billId" | "bankAccountId" | "bankDetails">> & { billId?: string | null; bankAccountId?: string | null; bankDetails?: string | null }

// Bank Account types
export interface BankAccount {
  id: string
  accountName: string
  accountNumber?: string | null
  bankName: string
  bankCode?: string | null
  swiftCode?: string | null
  currency: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
}

export interface CreateBankAccountInput {
  accountName: string
  bankName: string
  accountNumber?: string
  bankCode?: string
  swiftCode?: string
  currency?: string
  isDefault?: boolean
  isActive?: boolean
}

export interface PaymentOrdersStats {
  totalDraft: number
  totalPending: number
  totalApproved: number
  totalExecuted: number
  /** Money on its way (waiting for approval or approved) and already paid, each currency on its own. */
  byCurrency: Array<{ currency: string; toPay: number; executed: number }>
}

export interface FundBalanceSourceState {
  /** The organization has a running Kafka shadow build of its Fund balances. */
  available: boolean
  source: "crm" | "kafka"
}

// ─── Bank statements (lib/finance/bank-statement) ─────────────────────────────

export type BankCandidateKind = "invoice" | "invoicePayment" | "bill" | "billPayment" | "order" | "executedOrder"
export type BankOther = "fee" | "salary" | "tax" | "transfer" | "refund" | "income" | "expense"
export type BankReason = "number" | "taxId" | "account" | "amount" | "name" | "day"

export interface BankCandidate {
  kind: BankCandidateKind
  id: string
  number: string | null
  party: string | null
  /** For an invoice or a bill: what is still owed; otherwise the sum paid. */
  amount: number
  currency: string
  day: string | null
  /** When an invoice or a bill is due. */
  due?: string | null
  /** What the document is for, in its own words. */
  about: string | null
  score?: number
  /** Of everything a transfer can be divided between: the bank says it is this company's. */
  own?: boolean
}

export interface BankLine {
  id: string
  bankAccountId: string
  bookedAt: string
  direction: "in" | "out"
  amount: number
  currency: string
  counterpartyName: string | null
  counterpartyTaxId: string | null
  counterpartyAccount: string | null
  purpose: string | null
  bankReference: string | null
  status: "new" | "done" | "ignored"
  outcome: string | null
  category: string | null
  decidedAt: string | null
  /** One transfer for several documents that lost one of them: what the others say already; `amount` is only the rest. */
  written?: number
  /** One transfer for several documents, as the CRM would divide it (lib/finance/bank-statement/split.ts). */
  split?: { on: string[]; why: SplitWhy; docs: BankCandidate[] } | null
  /** The number of the invoice, bill or order a decided line became. */
  decidedWith: string | null
  sure: boolean
  /** The answer a person gave to the same movement before. */
  remembered: { category: BankOther; on: string } | null
  suggestions: Array<{ kind: BankCandidateKind; id: string; score: number; reasons: BankReason[]; candidate: BankCandidate }>
}

export interface BankData {
  /** The cash desk as a person counted it, with what was paid in cash since; `inBooks` — kept in the accounting, and not counted here. */
  desk: { amount: number; currency: string; countedAt: string | null; counted: number | null; inBooks: boolean } | null
  /** The bank's movements that wait for an answer in the accounting; null — no account of ours is kept there. */
  books: { waiting: number } | null
  accounts: Array<{ id: string; accountName: string; bankName: string; accountNumber: string | null; currency: string; balance: number | null; amount: number | null; balanceOn: string | null; waiting: number; /** Its statement is worked out in the accounting. */ inBooks: boolean }>
  statements: Array<{ id: string; bankAccountId: string; fileName: string; format: string; periodFrom: string | null; periodTo: string | null; lineCount: number; addedCount: number; uploadedAt: string; deletable: boolean }>
  lines: BankLine[]
}

export type BankColumnRole = "date" | "credit" | "debit" | "amount" | "counterparty" | "taxId" | "account" | "purpose" | "reference"
export interface BankTableShape { header: string[]; sample: string[][]; guess: Partial<Record<BankColumnRole, number>>; signature: string }

export type BankUploadResult =
  | { kind: "columns"; shape: BankTableShape }
  | { kind: "imported"; statementId: string; lines: number; added: number; known: number; closingBalance: string | null; periodFrom: string | null; periodTo: string | null }

export type BankDecision =
  | { kind: BankCandidateKind; id: string }
  | { kind: "other"; category: BankOther }
  | { kind: "ignore" }
  | { kind: "split"; parts: { kind: PartKind; id: string; amount: number }[]; rest: RestWord | null }
