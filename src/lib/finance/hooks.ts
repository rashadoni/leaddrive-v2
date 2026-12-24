"use client"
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
import { isOwnOrderToApprove } from "./payment-order-approval"
import type {
  FinanceDashboardData,
  ReceivablesData,
  PayablesStats,
  Bill,
  BillPayment,
  BillFile,
  BillInput,
  UpdateBillInput,
  Fund,
  FundTransaction,
  FundTransactionMutationResult,
  FundRule,
  CreateFundInput,
  CreateFundTransactionInput,
  CreateFundRuleInput,
  PaymentOrder,
  PaymentOrdersStats,
  PaymentRegistryEntry,
  PaymentRegistryStats,
  PaymentRegistryFilters,
  CreatePaymentOrderInput,
  UpdatePaymentOrderInput,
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
  /** A pending order this person may approve — not their own, unless they are an administrator. */
  canApprove: (order: { createdBy?: string | null }) => boolean
} {
  const { data: session } = useSession()
  const user = session?.user as { id?: string; role?: string } | undefined
  const role = (user?.role || "viewer") as Role
  const canWrite = checkPermission(role, "finance", "write")
  return {
    canWrite,
    canDelete: checkPermission(role, "finance", "delete"),
    canApprove: (order) => canWrite && !isOwnOrderToApprove(order, { userId: user?.id || "", role }),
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
  if (!res.ok) throw new FinanceApiError(json.error || "API error", typeof json.code === "string" ? json.code : undefined)
  return json.data ?? json
}

// ─── Finance Dashboard ─────────────────────────────────────────────────────

// `currency`: the figures are of one at a time; null is the organization's own. While another one loads, the previous
// figures stay — they carry their own currency, so nothing on the screen is mislabelled meanwhile.
export function useFinanceDashboard(year: number, dateRange?: { dateFrom?: string; dateTo?: string }, currency: string | null = null) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "dashboard", year, dateRange?.dateFrom ?? null, dateRange?.dateTo ?? null, currency, orgId],
    queryFn: () => {
      const qs = new URLSearchParams({ year: year.toString() })
      if (dateRange?.dateFrom) qs.set("dateFrom", dateRange.dateFrom)
      if (dateRange?.dateTo) qs.set("dateTo", dateRange.dateTo)
      if (currency) qs.set("currency", currency)
      return apiFetch<FinanceDashboardData>(`/api/finance/dashboard?${qs}`, orgId)
    },
    enabled: !!orgId,
    placeholderData: (previous, query) => (query?.queryKey.includes(orgId) ? previous : undefined),
  })
}

// ─── Receivables (A/R) ─────────────────────────────────────────────────────

export function useReceivables(dateRange?: { dateFrom?: string; dateTo?: string }, currency: string | null = null) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "receivables", orgId, dateRange?.dateFrom ?? null, dateRange?.dateTo ?? null, currency],
    queryFn: () => {
      const qs = new URLSearchParams()
      if (dateRange?.dateFrom) qs.set("dateFrom", dateRange.dateFrom)
      if (dateRange?.dateTo) qs.set("dateTo", dateRange.dateTo)
      if (currency) qs.set("currency", currency)
      const suffix = qs.toString() ? `?${qs}` : ""
      return apiFetch<ReceivablesData>(`/api/finance/receivables${suffix}`, orgId)
    },
    enabled: !!orgId,
    placeholderData: (previous, query) => (query?.queryKey.includes(orgId) ? previous : undefined),
  })
}

// ─── Payables (A/P) ────────────────────────────────────────────────────────

export function usePayables() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "payables", orgId],
    queryFn: () => apiFetch<Bill[]>("/api/finance/payables", orgId),
    enabled: !!orgId,
  })
}

export function usePayablesStats(dateRange?: { dateFrom?: string; dateTo?: string }, currency: string | null = null) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "payables-stats", orgId, dateRange?.dateFrom ?? null, dateRange?.dateTo ?? null, currency],
    queryFn: () => {
      const qs = new URLSearchParams()
      if (dateRange?.dateFrom) qs.set("dateFrom", dateRange.dateFrom)
      if (dateRange?.dateTo) qs.set("dateTo", dateRange.dateTo)
      if (currency) qs.set("currency", currency)
      const suffix = qs.toString() ? `?${qs}` : ""
      return apiFetch<PayablesStats>(`/api/finance/payables/stats${suffix}`, orgId)
    },
    enabled: !!orgId,
    placeholderData: (previous, query) => (query?.queryKey.includes(orgId) ? previous : undefined),
  })
}

export function useCreateBill() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: BillInput) =>
      apiFetch<Bill>("/api/finance/payables", orgId, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payables", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "payables-stats", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

export function useUpdateBill() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateBillInput & { id: string }) =>
      apiFetch<Bill>(`/api/finance/payables/${id}`, orgId, {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payables", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "payables-stats", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

/** The bill itself, as the supplier sent it. */
export function useAddBillFile() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ billId, file }: { billId: string; file: File }) => {
      const body = new FormData()
      body.append("file", file)
      return apiFetch<BillFile>(`/api/finance/payables/${billId}/files`, orgId, { method: "POST", body })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["finance", "payables", orgId] }),
  })
}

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

export function useRemoveBillFile() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ billId, fileId }: { billId: string; fileId: string }) =>
      apiFetch<void>(`/api/finance/payables/${billId}/files/${fileId}`, orgId, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["finance", "payables", orgId] }),
  })
}

export function useDeleteBill() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/finance/payables/${id}`, orgId, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payables", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "payables-stats", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

export function useBillPayments(billId: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "bill-payments", billId, orgId],
    queryFn: () => apiFetch<BillPayment[]>(`/api/finance/payables/${billId}/payments`, orgId),
    enabled: !!orgId && !!billId,
  })
}

export function useCreateBillPayment() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ billId, ...input }: { billId: string; amount: number; paymentMethod?: string; paymentDate?: string; reference?: string; notes?: string }) =>
      apiFetch<BillPayment>(`/api/finance/payables/${billId}/payments`, orgId, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["finance", "bill-payments", vars.billId, orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "payables", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "payables-stats", orgId] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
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

// ─── Payment Registry ──────────────────────────────────────────────────────

export function usePaymentRegistry(filters?: PaymentRegistryFilters, page = 1) {
  const orgId = useOrgId()
  const qs = new URLSearchParams()
  if (filters?.direction) qs.set("direction", filters.direction)
  if (filters?.dateFrom) qs.set("dateFrom", filters.dateFrom)
  if (filters?.dateTo) qs.set("dateTo", filters.dateTo)
  if (filters?.category) qs.set("category", filters.category)
  if (filters?.counterparty) qs.set("counterparty", filters.counterparty)
  if (filters?.sourceType) qs.set("sourceType", filters.sourceType)
  if (page > 1) qs.set("page", String(page))
  const query = qs.toString()
  return useQuery({
    queryKey: ["finance", "registry", orgId, query],
    queryFn: async () => {
      const res = await fetch(`/api/finance/registry${query ? `?${query}` : ""}`, {
        headers: { "Content-Type": "application/json", "x-organization-id": orgId },
      })
      const json = await res.json()
      if (!res.ok) throw new FinanceApiError(json.error || "API error", typeof json.code === "string" ? json.code : undefined)
      return json as { data: PaymentRegistryEntry[]; stats: PaymentRegistryStats; total: number }
    },
    enabled: !!orgId,
  })
}

// ─── Payment Orders ────────────────────────────────────────────────────────

export function usePaymentOrders(status?: string) {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "payment-orders", orgId, status],
    queryFn: () => apiFetch<PaymentOrder[]>(`/api/finance/payment-orders${status ? `?status=${status}` : ""}`, orgId),
    enabled: !!orgId,
  })
}

export function usePaymentOrdersStats() {
  const orgId = useOrgId()
  return useQuery({
    queryKey: ["finance", "payment-orders-stats", orgId],
    queryFn: () => apiFetch<PaymentOrdersStats>("/api/finance/payment-orders/stats", orgId),
    enabled: !!orgId,
  })
}

export function useCreatePaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CreatePaymentOrderInput) =>
      apiFetch<PaymentOrder>("/api/finance/payment-orders", orgId, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
    },
  })
}

export function useUpdatePaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: UpdatePaymentOrderInput & { id: string }) =>
      apiFetch<PaymentOrder>(`/api/finance/payment-orders/${id}`, orgId, {
        method: "PUT",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
    },
  })
}

export function useDeletePaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/finance/payment-orders/${id}`, orgId, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
    },
  })
}

export function useSubmitPaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<PaymentOrder>(`/api/finance/payment-orders/${id}/submit`, orgId, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
    },
  })
}

export function useApprovePaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<PaymentOrder>(`/api/finance/payment-orders/${id}/approve`, orgId, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
    },
  })
}

export function useRejectPaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiFetch<PaymentOrder>(`/api/finance/payment-orders/${id}/reject`, orgId, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
    },
  })
}

export function useExecutePaymentOrder() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<PaymentOrder>(`/api/finance/payment-orders/${id}/execute`, orgId, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders"] })
      qc.invalidateQueries({ queryKey: ["finance", "payment-orders-stats"] })
      qc.invalidateQueries({ queryKey: ["finance", "registry"] })
      qc.invalidateQueries({ queryKey: ["finance", "payables"] })
      qc.invalidateQueries({ queryKey: ["finance", "payables-stats"] })
      qc.invalidateQueries({ queryKey: ["finance", "dashboard"] })
    },
  })
}

// ─── Bank Accounts ─────────────────────────────────────────────────────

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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "bank-accounts"] })
    },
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "bank-accounts"] })
    },
  })
}

export function useDeleteBankAccount() {
  const orgId = useOrgId()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/finance/bank-accounts/${id}`, orgId, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance", "bank-accounts"] })
    },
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

export function useUndoBankLine() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: (lineId: string) => apiFetch<void>(`/api/finance/bank/lines/${lineId}`, orgId, { method: "DELETE" }),
    onSettled: refresh,
  })
}

export function useConfirmSureLines() {
  const orgId = useOrgId()
  const refresh = useRefreshFinance()
  return useMutation({
    mutationFn: (lineIds: string[]) =>
      apiFetch<{ done: number; skipped: string[] }>("/api/finance/bank/lines/sure", orgId, { method: "POST", body: JSON.stringify({ lineIds }) }),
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
