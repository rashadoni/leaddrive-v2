"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { useTranslations, useLocale } from "next-intl"
import { toast } from "sonner"
import { formatDate } from "@/lib/format-date"
import { usePayables, usePayablesStats, useUpdateBill, useDeleteBill, useFinanceAccess, FinanceApiError } from "@/lib/finance/hooks"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
} from "recharts"
import { Plus, DollarSign, AlertTriangle, Clock, CreditCard, Trash2, ArrowRight, XCircle, Paperclip, Pencil } from "lucide-react"
import type { Bill } from "@/lib/finance/types"
import { usePageJob } from "@/lib/client/page-job"
import { BillDialog, BillPaymentDialog, localDay } from "./bill-dialog"
import { CurrencySwitch, fmt, money, useAgingLabel } from "./finance-shared"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-muted text-foreground/70",
  pending: "bg-blue-100 text-blue-700",
  partially_paid: "bg-amber-100 text-amber-700",
  paid: "bg-green-100 text-green-700",
  overdue: "bg-red-100 text-red-700",
  cancelled: "bg-muted text-muted-foreground",
}

export function APDashboard() {
  const t = useTranslations("finance.ap")
  const agingLabel = useAgingLabel()
  const [asked, setAsked] = useState<string | null>(null)
  const locale = useLocale()
  const searchParams = useSearchParams()
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const hasCustomRange = !!dateFrom && !!dateTo

  const { data: bills, isLoading: billsLoading } = usePayables()
  const { data: stats, isLoading: statsLoading } = usePayablesStats(
    hasCustomRange ? { dateFrom, dateTo } : undefined,
    asked,
  )
  const updateBill = useUpdateBill()
  const deleteBill = useDeleteBill()
  const { canWrite, canDelete } = useFinanceAccess()
  // Selecting rows is only a way into the bulk actions; with none available
  // there is nothing to select for.
  const canSelect = canWrite || canDelete
  /** The bill in the window: a new one or one of the list. */
  const deepLinkedBillId = searchParams.get("billId")
  const [opened, setOpened] = useState<"new" | "new-file" | string | null>(deepLinkedBillId)
  // «Open» on the panel and in a notice names the bill; another link followed from here opens another one.
  const [followed, setFollowed] = useState(deepLinkedBillId)
  if (followed !== deepLinkedBillId) { setFollowed(deepLinkedBillId); if (deepLinkedBillId) setOpened(deepLinkedBillId) }
  // «Read a supplier's bill from a file» — Da Vinci's job on the page — is the new bill's own window.
  usePageJob("bill-file", canWrite, () => setOpened("new-file"))
  const [paying, setPaying] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  if (billsLoading || statsLoading) return <div className="p-8 text-center text-muted-foreground">{t("loading")}</div>

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  // The days and the currency chosen above are the table's too: the cards answered them, the list did not.
  const shown = (bills ?? []).filter((bill: Bill) => (!asked || bill.currency === asked)
    && (!hasCustomRange || (bill.issueDate.slice(0, 10) >= dateFrom && bill.issueDate.slice(0, 10) <= dateTo)))
  const allShown = shown.length > 0 && shown.every((bill: Bill) => selected.has(bill.id))
  const toggleAll = () => setSelected(allShown ? new Set() : new Set(shown.map((bill: Bill) => bill.id)))
  const clearSelection = () => setSelected(new Set())

  const failed = { onError: (error: unknown) => { toast.error(error instanceof FinanceApiError && error.code === "HAS_PAYMENTS" ? t("cancelHasPayments") : t("actionFailed")) } }
  const setStatus = (of: Bill[], status: string) => {
    of.forEach((bill) => updateBill.mutate({ id: bill.id, status }, failed))
    clearSelection()
  }
  const bulkDelete = () => {
    if (!confirm(t("confirmBulkDelete", { count: selectedBills.length }))) return
    selectedBills.forEach((bill: Bill) => deleteBill.mutate(bill.id, failed))
    clearSelection()
  }

  const selectedBills = shown.filter((b: Bill) => selected.has(b.id))
  const focusedBill = bills?.find((bill: Bill) => bill.id === deepLinkedBillId) || (selectedBills.length === 1 ? selectedBills[0] : null)
  // Each button acts on the bills it fits, and says how many: «Cancel» used to cancel the paid ones as well.
  const toWork = selectedBills.filter((b: Bill) => b.status === "draft" || b.status === "cancelled")
  const toCancel = selectedBills.filter((b: Bill) => !["paid", "cancelled"].includes(b.status) && b.paidAmount <= 0)

  const currency = stats?.currency ?? ""
  // Not yet due first: it used to share a bar with what is up to a month late.
  const AGING_COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#f97316", "#ef4444"]
  const agingData = (stats?.aging ?? []).map((bucket) => ({ ...bucket, label: agingLabel(bucket.label) }))
  // The due day itself is still in time, as on the server.
  const today = localDay()
  const openedBill = opened && opened !== "new" ? bills?.find((bill: Bill) => bill.id === opened) ?? null : null
  const payingBill = paying ? bills?.find((bill: Bill) => bill.id === paying) ?? null : null
  const categories = [...new Set((bills ?? []).flatMap((bill: Bill) => bill.category?.trim() || []))].sort((a, b) => a.localeCompare(b))

  return (
    <div className="space-y-6">
      {/* Date range filter */}
      <div className="flex items-center gap-2 flex-wrap">
        {stats && <CurrencySwitch currencies={stats.currencies} value={stats.currency} onChange={setAsked} />}
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        />
        <span className="text-xs text-muted-foreground">–</span>
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          min={dateFrom || undefined}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        />
        {hasCustomRange && (
          <button
            onClick={() => { setDateFrom(""); setDateTo("") }}
            className="h-9 px-3 rounded-md border border-input text-sm hover:bg-muted transition-colors"
          >
            {t("clearRange")}
          </button>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <SummaryCard title={t("totalPayables")} value={money(stats?.total || 0, currency)} icon={<CreditCard className="w-5 h-5" />} color="#8b5cf6" />
        <SummaryCard title={t("overdueTotal")} value={money(stats?.overdueTotal || 0, currency)} icon={<AlertTriangle className="w-5 h-5" />} color="#ef4444" />
        <SummaryCard title={t("overdueCount")} value={String(stats?.overdueCount || 0)} icon={<Clock className="w-5 h-5" />} color="#f59e0b" />
      </div>

      <div className="flex justify-between items-center">
        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("billsTitle")}</h3>
        {canWrite && (
          <Button size="sm" onClick={() => setOpened("new")}>
            <Plus className="w-4 h-4 mr-1" /> {t("newBill")}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Aging Chart */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t("agingTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            {agingData.some((b) => b.amount > 0) ? (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={agingData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => fmt(v)} />
                  <Tooltip formatter={(value) => [money(Number(value ?? 0), currency), t("tooltipAmount")]} />
                  <Bar dataKey="amount" radius={[6, 6, 0, 0]}>
                    {agingData.map((_, i) => (
                      <Cell key={i} fill={AGING_COLORS[i]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[220px] flex items-center justify-center text-sm text-muted-foreground">{t("noData")}</div>
            )}
          </CardContent>
        </Card>

        {/* Top Vendors */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t("topVendors")}</CardTitle>
          </CardHeader>
          <CardContent>
            {stats?.topVendors && stats.topVendors.length > 0 ? (
              <div className="space-y-2">
                {stats.topVendors.map((v, i) => (
                  <div key={i} className="flex items-center justify-between py-2 border-b last:border-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-muted-foreground w-5">{i + 1}</span>
                      <div>
                        <p className="text-sm font-medium">{v.vendorName}</p>
                        <p className="text-xs text-muted-foreground">{t("billCount", { count: v.billCount })}</p>
                      </div>
                    </div>
                    <p className="text-sm font-bold tabular-nums">{money(v.amount, currency)}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-[220px] flex items-center justify-center text-sm text-muted-foreground">{t("noVendors")}</div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bulk Actions Bar */}
      {canSelect && selectedBills.length > 0 && (
        <div className="flex items-center gap-3 p-3 rounded-lg border border-blue-200 bg-blue-50 dark:bg-blue-950/30 dark:border-blue-800">
          <span className="text-sm font-medium text-blue-800 dark:text-blue-300">
            {t("selected", { count: selectedBills.length })}
          </span>
          <div className="flex gap-2 ml-auto">
            {canWrite && toWork.length > 0 && (
              <Button size="sm" variant="outline" className="h-7 text-xs text-blue-700" onClick={() => setStatus(toWork, "pending")} data-testid="bulk-to-work">
                <ArrowRight className="w-3 h-3 mr-1" /> {t("toWork")} · {toWork.length}
              </Button>
            )}
            {canWrite && toCancel.length > 0 && (
              <Button size="sm" variant="outline" className="h-7 text-xs text-amber-700" onClick={() => { if (confirm(t("confirmBulkCancel", { count: toCancel.length }))) setStatus(toCancel, "cancelled") }} data-testid="bulk-cancel">
                <XCircle className="w-3 h-3 mr-1" /> {t("bulkCancel")} · {toCancel.length}
              </Button>
            )}
            {canDelete && (
              <Button size="sm" variant="outline" className="h-7 text-xs text-red-700" onClick={bulkDelete}>
                <Trash2 className="w-3 h-3 mr-1" /> {t("bulkDelete")}
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={clearSelection}>
              {t("bulkDeselect")}
            </Button>
          </div>
        </div>
      )}

      {/* Bills Table */}
      <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${focusedBill ? "xl:grid-cols-[minmax(0,1fr)_360px]" : ""}`}>
        <Card>
          <CardContent className="pt-4">
            {shown.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="py-2 px-2 w-8">
                      {canSelect && (
                        <input type="checkbox" checked={allShown} onChange={toggleAll} className="rounded border-input" />
                      )}
                    </th>
                    <th className="py-2 px-2 font-medium text-muted-foreground">{t("colBillNumber")}</th>
                    <th className="py-2 px-2 font-medium text-muted-foreground">{t("colVendor")}</th>
                    <th className="py-2 px-2 font-medium text-muted-foreground">{t("colStatus")}</th>
                    <th className="py-2 px-2 font-medium text-muted-foreground text-right">{t("colAmount")}</th>
                    <th className="py-2 px-2 font-medium text-muted-foreground text-right">{t("colBalance")}</th>
                    <th className="py-2 px-2 font-medium text-muted-foreground text-right">{t("colDueDate")}</th>
                    <th className="py-2 px-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((bill: Bill) => {
                    const isOverdue = bill.status === "overdue" || (bill.dueDate && bill.dueDate.slice(0, 10) < today && bill.balanceDue > 0 && !["paid", "cancelled"].includes(bill.status))
                    const isFocused = focusedBill?.id === bill.id
                    return (
                    <tr key={bill.id} className={`border-b last:border-0 hover:bg-muted/50 ${isOverdue ? "bg-red-50/50 dark:bg-red-950/20" : ""} ${selected.has(bill.id) ? "bg-blue-50/50 dark:bg-blue-950/20" : ""} ${isFocused ? "outline outline-1 outline-primary/40" : ""}`}>
                      <td className="py-2 px-2">
                        {canSelect && (
                          <input type="checkbox" checked={selected.has(bill.id)} onChange={() => toggleSelect(bill.id)} className="rounded border-input" />
                        )}
                      </td>
                      <td className="py-2 px-2 font-medium">
                        <button type="button" className="inline-flex items-center gap-1.5 text-left hover:underline" onClick={() => setOpened(bill.id)}>
                          {bill.billNumber}
                          {(bill.files?.length ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-xs font-normal text-muted-foreground" title={t("filesCount", { count: bill.files!.length })}>
                              <Paperclip className="h-3 w-3" /> {bill.files!.length}
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="py-2 px-2">
                        {bill.vendorName}
                        <span className="block text-xs text-muted-foreground">{bill.title}</span>
                      </td>
                      <td className="py-2 px-2">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[bill.status] || ""}`}>
                          {{ draft: t("statusDraft"), pending: t("statusPending"), partially_paid: t("statusPartial"), paid: t("statusPaid"), overdue: t("statusOverdue"), cancelled: t("statusCancelled") }[bill.status] || bill.status}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{money(bill.totalAmount, bill.currency)}</td>
                      <td className="py-2 px-2 text-right tabular-nums font-bold whitespace-nowrap">{money(bill.balanceDue, bill.currency)}</td>
                      <td className="py-2 px-2 text-right text-xs text-muted-foreground">
                        {bill.dueDate ? formatDate(bill.dueDate, locale, { timeZone: "UTC" }) : "—"}
                      </td>
                      <td className="py-2 px-2 text-right">
                        <div className="flex gap-1 justify-end">
                          {canWrite && (
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpened(bill.id)}>
                              <Pencil className="w-3 h-3 mr-1" /> {t("edit")}
                            </Button>
                          )}
                          {canWrite && (bill.status === "draft" || bill.status === "cancelled") && (
                            <Button size="sm" variant="outline" className="h-7 text-xs text-blue-700" onClick={() => updateBill.mutate({ id: bill.id, status: "pending" }, failed)}>
                              <ArrowRight className="w-3 h-3 mr-1" /> {t("toWork")}
                            </Button>
                          )}
                          {canWrite && bill.status !== "paid" && bill.status !== "cancelled" && (
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPaying(bill.id)}>
                              <DollarSign className="w-3 h-3 mr-1" /> {t("pay")}
                            </Button>
                          )}
                          {canDelete && (
                            <Button size="sm" variant="ghost" className="h-7 text-xs text-red-500" onClick={() => { if (confirm(t("confirmDelete"))) deleteBill.mutate(bill.id, failed) }}>
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
                </table>
              </div>
            ) : (
              <div className="py-12 text-center text-muted-foreground text-sm">{t(bills?.length ? "noBillsShown" : "noBills")}</div>
            )}
          </CardContent>
        </Card>
        {focusedBill ? (
          <AdvisorRecordWidget entityType="bill" entityId={focusedBill.id} title="Advisor risk" />
        ) : null}
      </div>

      {(opened === "new" || opened === "new-file") && <BillDialog bill={null} readOnly={false} fromFile={opened === "new-file"} mayRemoveFiles={canDelete} categories={categories} onClose={() => setOpened(null)} />}
      {openedBill && <BillDialog key={openedBill.id} bill={openedBill} readOnly={!canWrite} mayRemoveFiles={canDelete} categories={categories} onClose={() => setOpened(null)} />}
      {payingBill && <BillPaymentDialog bill={payingBill} onClose={() => setPaying(null)} />}
    </div>
  )
}

function SummaryCard({ title, value, icon, color }: { title: string; value: string; icon: React.ReactNode; color: string }) {
  const signalColor = color === "#ef4444" || color === "#f59e0b" ? color : undefined
  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm">
      <div className="relative p-4 pt-5 flex justify-between items-center">
        <div>
          <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">{title}</p>
          <p className="text-xl font-bold mt-1 tabular-nums text-foreground">{value}</p>
        </div>
        <div className="p-2.5 rounded-xl bg-muted text-muted-foreground" style={{ color: signalColor }}>{icon}</div>
      </div>
    </div>
  )
}
