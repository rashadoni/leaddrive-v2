"use client"
import type { ExpenseAnswerWord, ExpensePage } from "@/lib/finance/bank-statement/expenses-store"
import type { BillFormField, BillReadGap, BillReadValues } from "@/lib/finance/bill-read"
import { fundRuleBody } from "@/lib/finance/fund-rule-request"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"
import type { AnswerInput } from "./vat/store"
import type { VatView } from "./vat/types"
import type { AnalysisPeriod, EQaimeAnalysis } from "./e-qaime-analysis"
import type { EQaimeRisks } from "./e-qaime-risks"
import type { FinancePanel } from "./panel-types"
import type { MoneyUndo } from "./money/money"
import type { MoneyList, MoneyYearAnswer } from "./money/store"
import type {
  Fund,
  FundTransaction,
  FundTransactionMutationResult,
  FundRule,
  CreateFundInput,
  CreateFundTransactionInput,
  CreateFundRuleInput,
  BankAccount,
  CreateBankAccountInput,
  FundBalanceSourceState,
  BankCandidate,
  BankColumnRole,
  BankData,
  BankDecision,
  BankUploadResult,
} from "./types"

function useOrgId() {
  const { data: session } = useSession()
  return (session?.user as any)?.organizationId || ""
}

/**
 * What the signed-in person may do in treasury — asked of `checkPermission` on
 * the `finance` scope, the same question the server asks of every request to
 * /api/finance. These screens do not show a refused request: a mutation that
 * fails simply does nothing. So a control the server would refuse is not drawn,
 * rather than left as a button that does not work.
 *
 * Read-only until the session has loaded.
 */
export function useFinanceAccess(): {
  canWrite: boolean
  canDelete: boolean
} {
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  return {
    canWrite: checkPermission(role, "finance", "write"),
    canDelete: checkPermission(role, "finance", "delete"),
  }
}

/** A refused request, with the server's code: the screen says it in the reader's language. */
export class FinanceApiError extends Error {
  constructor(message: string, readonly code?: string, readonly details?: Record<string, unknown>) {
    super(message)
  }
}

async function apiFetch<T>(url: string, orgId: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      // A form with a file names its own type, with the boundary in it.
      ...(options?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      "x-organization-id": orgId,
      ...options?.headers,
    },
  })
  const json = await res.json()
  if (!res.ok) throw new FinanceApiError(json.error || "API error", typeof json.code === "string" ? json.code : undefined, json.details)
  return json.data ?? json
}

// ─── Payables (A/P) ────────────────────────────────────────────────────────

/** What a supplier's bill file says (src/lib/finance/bill-read.ts). Nothing is saved by the reading. */
export interface BillFileRead {
  values: BillReadValues
  gaps: Partial<Record<BillFormField, BillReadGap>>
  vendor: { id: string; name: string } | null
}

export function useReadBillFile() {
  const orgId = useOrgId()
  return useMutation({
    mutationFn: (file: File) => {
      const body = new FormData()
      body.append("file", file)
      return apiFetch<BillFileRead>("/api/finance/payables/read-file", orgId, { method: "POST", body })
    },
  })
}

// ─── Funds ──────────────────────────────────────────────────────────────────

export function useFunds() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "funds", orgId],
    queryFn: () => apiFetch<Fund[]>("/api/finance/funds", orgId),
    enabled: !!orgId,
    // A card that waits for Kafka to fold its latest operation looks again
    // shortly; the pilot worker runs every minute.
    refetchInterval: (query) => (query.state.data?.some(f => f.balanceSource === "kafka-catching-up") ? 20_000 : false),
  })
}

export function useFundBalanceSource() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "fund-balance-source", orgId],
    queryFn: () => apiFetch<FundBalanceSourceState>("/api/finance/funds/balance-source", orgId),
    enabled: !!orgId,
  })
}

export function useSetFundBalanceSource() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (source: FundBalanceSourceState["source"]) =>
      apiFetch<FundBalanceSourceState>("/api/finance/funds/balance-source", orgId, {
        method: "PUT",
        body: JSON.stringify({ source }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "fund-balance-source", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "funds", orgId] })
    },
  })
}

export function useCreateFund() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ idempotencyKey, ...input }: CreateFundInput) =>
      apiFetch<Fund>("/api/finance/funds", orgId, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "funds", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

export function useUpdateFund() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: Omit<Partial<CreateFundInput>, "idempotencyKey"> & { id: string }) =>
      apiFetch<Fund>(`/api/finance/funds/${id}`, orgId, {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "funds", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

export function useDeleteFund() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/finance/funds/${id}`, orgId, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "funds", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

export function useFundTransactions(fundId: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "fund-transactions", fundId, orgId],
    queryFn: () => apiFetch<FundTransaction[]>(`/api/finance/funds/${fundId}/transactions`, orgId),
    enabled: !!orgId && !!fundId,
  })
}

export function useCreateFundTransaction() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ fundId, idempotencyKey, ...input }: CreateFundTransactionInput) =>
      apiFetch<FundTransactionMutationResult>(`/api/finance/funds/${fundId}/transactions`, orgId, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(input),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["finance", "fund-transactions", vars.fundId, orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "funds", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

export function useFundRules(fundId: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "fund-rules", fundId, orgId],
    queryFn: () => apiFetch<FundRule[]>(`/api/finance/funds/${fundId}/rules`, orgId),
    enabled: !!orgId && !!fundId,
  })
}

export function useCreateFundRule() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateFundRuleInput) =>
      apiFetch<FundRule>(`/api/finance/funds/${input.fundId}/rules`, orgId, {
        method: "POST",
        body: JSON.stringify(fundRuleBody(input)),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["finance", "fund-rules", vars.fundId, orgId] })
    },
  })
}

export function useUpdateFundRule() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, fundId, ...input }: Partial<CreateFundRuleInput> & { id: string; fundId: string; isActive?: boolean }) =>
      apiFetch<FundRule>(`/api/finance/funds/${fundId}/rules`, orgId, {
        method: "PUT",
        body: JSON.stringify({ id, ...input }),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["finance", "fund-rules", vars.fundId, orgId] })
    },
  })
}

export function useDeleteFundRule() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, fundId }: { id: string; fundId: string }) =>
      apiFetch<void>(`/api/finance/funds/${fundId}/rules`, orgId, {
        method: "DELETE",
        body: JSON.stringify({ id }),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["finance", "fund-rules", vars.fundId, orgId] })
    },
  })
}

// ─── Bank Accounts ─────────────────────────────────────────────────────

/** The «Bank» tab keeps the accounts in an answer of its own: a first account did not open it until a reload. */
const refreshAccounts = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: ["finance", "bank-accounts"] })
  qc.invalidateQueries({ queryKey: ["finance", "bank"] })
}

export function useBankAccounts() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "bank-accounts", orgId],
    queryFn: () => apiFetch<BankAccount[]>("/api/finance/bank-accounts", orgId),
    enabled: !!orgId,
  })
}

export function useCreateBankAccount() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateBankAccountInput) =>
      apiFetch<BankAccount>("/api/finance/bank-accounts", orgId, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => refreshAccounts(qc),
  })
}

export function useUpdateBankAccount() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: Partial<CreateBankAccountInput> & { id: string }) =>
      apiFetch<BankAccount>(`/api/finance/bank-accounts/${id}`, orgId, {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    onSuccess: () => refreshAccounts(qc),
  })
}

export function useDeleteBankAccount() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/finance/bank-accounts/${id}`, orgId, { method: "DELETE" }),
    onSuccess: () => refreshAccounts(qc),
  })
}

// ─── E-qaimə (invoices read from e-Taxes by the Chrome extension) ─────────

export interface EQaimeRowView {
  id: string
  direction: "inbox" | "outbox"
  serialNumber: string
  kind: string | null
  docType: string | null
  status: string
  issuedAt: string
  ownVoen: string
  ownName: string
  counterpartyVoen: string | null
  counterpartyName: string
  company: { id: string; name: string } | null
  netAmount: string
  vatAmount: string
  exciseAmount: string
  roadTaxAmount: string
  totalAmount: string
  sourceSerials: string[]
  hasPdf: boolean
  bill: { id: string; number: string; status: string } | null
  /** The warehouse receipt made from it (ERP card 024a), and whether it brings goods at all. */
  receipt?: { id: string; number: string } | null
  goods?: boolean
  portalSyncedAt: string
}

export interface EQaimeTile {
  count: number
  liveCount: number
  total: string
  vat: string
}

export interface EQaimeList {
  data: EQaimeRowView[]
  page: number
  pageSize: number
  total: number
  tiles: { inbox: EQaimeTile; outbox: EQaimeTile }
  companies: { voen: string; name: string; count: number }[]
  lastSync: { at: string; ownVoen: string; ownName: string; by: string | null } | null
}

/** The tab's query string; the Excel link takes the same one. */
export function eQaimeQuery(filters: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") qs.set(key, String(value))
  }
  return qs.toString()
}

export function useEQaimeInvoices(filters: Record<string, string | number | undefined>) {
  const orgId = useOrgId()
  const query = eQaimeQuery(filters)
  return useQuery({
    queryKey: ["finance", "e-qaime", query, orgId],
    queryFn: async (): Promise<EQaimeList> => {
      const res = await fetch(`/api/finance/e-qaime?${query}`, { headers: { "x-organization-id": orgId } })
      const json = await res.json()
      if (!res.ok) throw new FinanceApiError(json.error || "API error", typeof json.code === "string" ? json.code : undefined)
      return json as EQaimeList
    },
    enabled: !!orgId,
    placeholderData: (previous) => previous,
  })
}

async function eQaimeCall<T>(orgId: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/finance/e-qaime/${path}`, {
    headers: { "x-organization-id": orgId, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new FinanceApiError(json.error || "API error", typeof json.code === "string" ? json.code : undefined, json.details)
  return json.data as T
}

export function useEQaimeAnalysis(period: AnalysisPeriod, own: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "e-qaime", "analysis", period, own, orgId],
    queryFn: () => eQaimeCall<EQaimeAnalysis & { capped: boolean }>(orgId, `analysis?${eQaimeQuery({ period, own })}`),
    enabled: !!orgId,
    placeholderData: (previous) => previous,
  })
}

export function useEQaimeRisks(own: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "e-qaime", "risks", own, orgId],
    queryFn: () => eQaimeCall<EQaimeRisks & { capped: boolean }>(orgId, `risks?${eQaimeQuery({ own })}`),
    enabled: !!orgId,
    placeholderData: (previous) => previous,
  })
}

/** Asks the registry about one VÖEN; the list is read again by whoever pressed, once their asking is over. */
export function useCheckEQaimeParty() {
  const orgId = useOrgId()
  return (voen: string) => eQaimeCall<{ asked: boolean }>(orgId, "risks/check", { voen })
}

export function useEQaimeBill() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; billId?: string; evenIfSimilar?: boolean }) => eQaimeCall<{ billId: string }>(orgId, `${id}/bill`, body),
    onSettled: () => qc.invalidateQueries({ queryKey: ["finance"] }),
  })
}

// ─── Bank statements ─────────────────────────────────────────────────────────

/** Everything a decision on the bank moves: the invoices, bills and orders it pays, the overview's money. */
function useRefreshFinance() {
  const qc = useQueryClient()
  return () => {
    qc.invalidateQueries({ queryKey: ["finance"] })
    qc.invalidateQueries({ queryKey: ["invoices"] })
  }
}

export function useBank(view: "todo" | "done", account: string | null) {
  const orgId = useOrgId()
  const params = new URLSearchParams({ view })
  if (account) params.set("account", account)
  return useQuery({
    queryKey: ["finance", "bank", orgId, view, account],
    queryFn: () => apiFetch<BankData>(`/api/finance/bank?${params}`, orgId),
    enabled: !!orgId,
  })
}

/** «Xərclərə nəzər»: the expenses worth a look (lib/finance/bank-statement/expenses). */
export function useExpenses() {
  const orgId = useOrgId()
  return useQuery({ queryKey: ["finance", "bank-expenses", orgId], queryFn: () => apiFetch<ExpensePage>("/api/finance/bank/expenses", orgId), enabled: !!orgId })
}

export function useAnswerExpense() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { key: string; answer: ExpenseAnswerWord | null }) => apiFetch<void>("/api/finance/bank/expenses", orgId, { method: "PUT", body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["finance", "bank-expenses"] }),
  })
}

export function useUploadStatement() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: ({ bankAccountId, file, columns }: { bankAccountId: string; file: File; columns?: Partial<Record<BankColumnRole, number>> }) => {
      const body = new FormData()
      body.append("bankAccountId", bankAccountId)
      body.append("file", file)
      if (columns) body.append("columns", JSON.stringify(columns))
      return apiFetch<BankUploadResult>("/api/finance/bank/statements", orgId, { method: "POST", body })
    },
    onSuccess: (result) => { if (result.kind === "imported") refresh() },
  })
}

export function useDeleteStatement() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/api/finance/bank/statements/${id}`, orgId, { method: "DELETE" }),
    onSuccess: refresh,
  })
}

export function useDecideBankLine() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: ({ lineId, decision }: { lineId: string; decision: BankDecision }) =>
      apiFetch<void>(`/api/finance/bank/lines/${lineId}`, orgId, { method: "POST", body: JSON.stringify(decision) }),
    onSettled: refresh,
  })
}

/** The answers a person has just given, taken back by them; the lines wait for a word again. */
export function useTakeBackAnswers() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: async (lineIds: string[]) => {
      for (const id of lineIds) await apiFetch<void>(`/api/finance/bank/lines/${id}/undo`, orgId, { method: "POST" })
    },
    onSettled: refresh,
  })
}

/** A payment of the list taken back, whichever way it was written (administrators: each route says so itself). */
export function useUndoMoney() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: (undo: MoneyUndo) => {
      const [url, method] = undo.kind === "line" ? [`/api/finance/bank/lines/${undo.id}`, "DELETE"]
        : undo.kind === "invoicePayment" ? [`/api/v1/invoices/${undo.of}/payments/${undo.id}`, "DELETE"]
          : undo.kind === "billPayment" ? [`/api/finance/payables/${undo.of}/payments/${undo.id}`, "DELETE"] : [`/api/finance/payment-orders/${undo.id}/undo`, "POST"]
      return apiFetch<void>(url, orgId, { method })
    },
    onSettled: refresh,
  })
}

export function useSaveCashDesk() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: (input: { amount: number; currency: string }) => apiFetch<void>("/api/finance/bank/cash", orgId, { method: "PUT", body: JSON.stringify(input) }),
    onSuccess: refresh,
  })
}

/** What came and what went. While another question loads, the previous answer stays: it names its own period and currency. */
export function useMoneyList(query: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "money", orgId, query],
    queryFn: () => apiFetch<MoneyList>(`/api/finance/money${query ? `?${query}` : ""}`, orgId),
    enabled: !!orgId,
    placeholderData: (previous, last) => (last?.queryKey.includes(orgId) ? previous : undefined),
  })
}

export function useMoneyYear(year: number | null, currency: string | null) {
  const orgId = useOrgId()
  const params = new URLSearchParams({ ...(year ? { year: String(year) } : {}), ...(currency ? { currency } : {}) }).toString()
  return useQuery({
    queryKey: ["finance", "money-year", orgId, params],
    queryFn: () => apiFetch<MoneyYearAnswer>(`/api/finance/money/year${params ? `?${params}` : ""}`, orgId),
    enabled: !!orgId,
    placeholderData: (previous, last) => (last?.queryKey.includes(orgId) ? previous : undefined),
  })
}

export function useConfirmSureLines() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: (lineIds: string[]) =>
      apiFetch<{ done: number; confirmed: string[]; skipped: string[] }>("/api/finance/bank/lines/sure", orgId, { method: "POST", body: JSON.stringify({ lineIds }) }),
    onSettled: refresh,
  })
}

export function useBankLineChoices(lineId: string | null) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "bank-choices", orgId, lineId],
    queryFn: () => apiFetch<BankCandidate[]>(`/api/finance/bank/lines/${lineId}/choices`, orgId),
    enabled: !!orgId && !!lineId,
  })
}

/** Everything a transfer can be divided between: read when somebody ticks the documents by hand. */
export function useBankLineDocuments(lineId: string, enabled: boolean) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "bank-choices", orgId, lineId, "many"],
    queryFn: () => apiFetch<BankCandidate[]>(`/api/finance/bank/lines/${lineId}/choices?many=1`, orgId),
    enabled: !!orgId && enabled,
  })
}

/** What was paid ahead pays this invoice or bill. */
export function useApplyAdvance() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: ({ kind, id }: { kind: "invoice" | "bill"; id: string }) =>
      apiFetch<{ used: number; currency: string }>(kind === "invoice" ? `/api/v1/invoices/${id}/advance` : `/api/finance/payables/${id}/advance`, orgId, { method: "POST" }),
    onSettled: refresh,
  })
}

// ─── «ƏDV» ───────────────────────────────────────────────────────────────────

export function useVat(own: string | null, month: string | null) {
  const orgId = useOrgId()
  const params = new URLSearchParams()
  if (own) params.set("own", own)
  if (month) params.set("month", month)
  return useQuery({
    queryKey: ["finance", "vat", orgId, own, month],
    queryFn: () => apiFetch<VatView>(`/api/finance/vat?${params}`, orgId),
    enabled: !!orgId,
    placeholderData: (previous) => previous,
  })
}

export type VatAction =
  | { path: "profile"; method: "PUT"; body: { ownVoen: string; startMonth: string; openingDebt: number } }
  | { path: "payments"; method: "POST"; body: { ownVoen: string; invoiceId: string; day: string; vat: number } | { ownVoen: string; invoiceId: string; bankLineId: string } | { ownVoen: string; invoiceId: string; paymentId: string } }
  | { path: `payments/${string}`; method: "PUT" }
  | { path: "answers"; method: "PUT"; body: AnswerInput }
  | { path: "sent"; method: "POST"; body: { ownVoen: string; month: string; registrationNo?: string } }
  | { path: "sent"; method: "PUT"; body: { ownVoen: string; month: string } }

/** Everything a person does on the tab: one request, then the figures are read again. */
export function useVatAction() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (action: VatAction) =>
      apiFetch<unknown>(`/api/finance/vat/${action.path}`, orgId, { method: action.method, ...("body" in action ? { body: JSON.stringify(action.body) } : {}) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["finance"] }),
  })
}

type VatTie = Extract<VatAction, { path: "payments"; method: "POST" }>["body"]

/** Several payments tied to their invoices at one press: one after another, the figures read once at the end. */
export function useVatTieMany() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ties: VatTie[]) => {
      let done = 0
      for (const body of ties) {
        try { await apiFetch<unknown>("/api/finance/vat/payments", orgId, { method: "POST", body: JSON.stringify(body) }); done += 1 } catch { /* counted below */ }
      }
      return { done, failed: ties.length - done }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["finance"] }),
  })
}

// ─── The panel ───────────────────────────────────────────────────────────────

export function useFinancePanel(currency: string | null) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "panel", orgId, currency],
    queryFn: () => apiFetch<FinancePanel>(`/api/finance/panel${currency ? `?currency=${currency}` : ""}`, orgId),
    enabled: !!orgId,
    placeholderData: (previous) => previous,
  })
}
