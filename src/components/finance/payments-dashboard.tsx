"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { useTranslations, useLocale } from "next-intl"
import { OTHER_CATEGORIES } from "@/lib/finance/bank-statement/sources"
import { formatDate } from "@/lib/format-date"
import { usePaymentRegistry } from "@/lib/finance/hooks"
import { CurrencySwitch, fmt } from "./finance-shared"
import { FinanceKpiCard } from "./finance-kpi-card"
import { BankAccountsManager } from "./bank-accounts"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { ArrowDownLeft, ArrowUpRight, Activity, Clock, Building2 } from "lucide-react"
import type { PaymentRegistryFilters } from "@/lib/finance/types"

const DIRECTION_COLORS: Record<string, string> = {
  incoming: "bg-green-100 text-green-700",
  outgoing: "bg-red-100 text-red-700",
}

/** Registry sources said in words; anything else shows its code. */
const SOURCE_WORDS = ["invoice_payment", "bill_payment", "payment_order", "fund_transaction", "bank_line", "erp_payment"]

const SUB_TABS = ["registry", "bank-accounts"]

/** The register of every movement of money, and the company's accounts. What is to be paid is «Biz ödəyirik» (./pay). */
export function PaymentsDashboard() {
  const t = useTranslations("finance.pod")
  const tb = useTranslations("finance.bank")
  // The bank's «Other» kinds are «bank:fee», «bank:salary» …: said as the bank screen says them.
  const categoryText = (category: string | null | undefined) => {
    if (!category) return "—"
    const own = ({ vendor_payment: t("categoryVendor"), revenue: t("categoryRevenue"), fund_allocation: t("categoryFund") } as Record<string, string>)[category]
    if (own) return own
    const bank = category.startsWith("bank:") ? category.slice(5) : null
    return bank && (OTHER_CATEGORIES as readonly string[]).includes(bank) ? tb(`categories.${bank}`) : category
  }
  const locale = useLocale()
  const searchParams = useSearchParams()
  const view = searchParams.get("view")
  const [subTab, setSubTab] = useState(view && SUB_TABS.includes(view) ? view : "registry")
  const [filters, changeFilters] = useState<PaymentRegistryFilters>({})
  const [registryPage, setRegistryPage] = useState(1)
  // Another filter is another list: page 3 of the old one was empty.
  const setFilters = (next: (now: PaymentRegistryFilters) => PaymentRegistryFilters) => { changeFilters(next); setRegistryPage(1) }

  const { data: registryData, isLoading: registryLoading } = usePaymentRegistry(filters, registryPage)
  const registryStats = registryData?.stats
  const [asked, setAsked] = useState<string | null>(null)
  const moved = registryStats?.byCurrency.find((row) => row.currency === asked) ?? registryStats?.byCurrency[0]

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      {registryStats && moved && (
        <CurrencySwitch currencies={registryStats.byCurrency.map((row) => row.currency)} value={moved.currency} onChange={setAsked} />
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <FinanceKpiCard
          title={t("incomingPayments")}
          value={moved?.incoming ?? 0}
          currency={moved?.currency ?? ""}
          icon={<ArrowDownLeft className="w-5 h-5" />}
          color="#22c55e"
        />
        <FinanceKpiCard
          title={t("outgoingPayments")}
          value={moved?.outgoing ?? 0}
          currency={moved?.currency ?? ""}
          icon={<ArrowUpRight className="w-5 h-5" />}
          color="#8b5cf6"
        />
        <FinanceKpiCard
          title={t("netFlow")}
          value={moved?.net ?? 0}
          currency={moved?.currency ?? ""}
          icon={<Activity className="w-5 h-5" />}
          color="#3b82f6"
        />
        <FinanceKpiCard
          title={t("pendingExecution")}
          value={registryStats?.pendingOrdersCount || 0}
          icon={<Clock className="w-5 h-5" />}
          color="#f59e0b"
          currency=""
        />
      </div>

      <p className="-mt-3 text-xs text-muted-foreground">{t("statsNote")}</p>

      {/* Sub-tabs */}
      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList>
          <TabsTrigger value="registry" className="gap-1.5">
            <Activity className="w-4 h-4" />
            {t("registry")}
          </TabsTrigger>
          <TabsTrigger value="bank-accounts" className="gap-1.5">
            <Building2 className="w-4 h-4" />
            {t("accountShort")}
          </TabsTrigger>
        </TabsList>

        {/* Registry */}
        <TabsContent value="registry" className="space-y-4">
          <div className="flex flex-wrap gap-3 items-end">
            <div>
              <Label className="text-xs">{t("filterDirection")}</Label>
              <Select
                className="w-[140px] h-8"
                value={filters.direction || "all"}
                onChange={(e) => {
                  const value = e.target.value as PaymentRegistryFilters["direction"] | "all"
                  setFilters((p) => ({ ...p, direction: value === "all" ? undefined : value }))
                }}
              >
                <option value="all">{t("directionAll")}</option>
                <option value="incoming">{t("directionIncoming")}</option>
                <option value="outgoing">{t("directionOutgoing")}</option>
              </Select>
            </div>
            <div>
              <Label className="text-xs">{t("filterCategory")}</Label>
              <Select className="w-[180px] h-8" value={filters.category || "all"} onChange={(e) => setFilters((p) => ({ ...p, category: e.target.value === "all" ? undefined : e.target.value }))}>
                <option value="all">{t("categoryAll")}</option>
                <option value="vendor_payment">{t("categoryVendor")}</option>
                <option value="revenue">{t("categoryRevenue")}</option>
                <option value="fund_allocation">{t("categoryFund")}</option>
              </Select>
            </div>
            <div>
              <Label className="text-xs">{t("filterFrom")}</Label>
              <Input type="date" className="h-8 w-[140px]" value={filters.dateFrom || ""} onChange={(e) => setFilters((p) => ({ ...p, dateFrom: e.target.value || undefined }))} />
            </div>
            <div>
              <Label className="text-xs">{t("filterTo")}</Label>
              <Input type="date" className="h-8 w-[140px]" value={filters.dateTo || ""} onChange={(e) => setFilters((p) => ({ ...p, dateTo: e.target.value || undefined }))} />
            </div>
            <div>
              <Label className="text-xs">{t("filterCounterparty")}</Label>
              <Input className="h-8 w-[160px]" placeholder={t("filterSearch")} value={filters.counterparty || ""} onChange={(e) => setFilters((p) => ({ ...p, counterparty: e.target.value || undefined }))} />
            </div>
          </div>

          {registryLoading ? (
            <div className="p-8 text-center text-muted-foreground">{t("loading")}</div>
          ) : !registryData?.data?.length ? (
            <Card><CardContent className="p-8 text-center text-muted-foreground">{t("registryEmpty")}</CardContent></Card>
          ) : (
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/30">
                        <th className="text-left p-3 font-medium">{t("colDate")}</th>
                        <th className="text-center p-3 font-medium">{t("colDirection")}</th>
                        <th className="text-left p-3 font-medium">{t("colCounterparty")}</th>
                        <th className="text-left p-3 font-medium">{t("colCategory")}</th>
                        <th className="text-right p-3 font-medium">{t("colAmount")}</th>
                        <th className="text-left p-3 font-medium">{t("colSource")}</th>
                        <th className="text-left p-3 font-medium">{t("colDescription")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {registryData.data.map((e) => {
                        const dirLabel = e.direction === "incoming" ? t("directionIncoming") : t("directionOutgoing")
                        const dirColor = DIRECTION_COLORS[e.direction] || ""
                        return (
                          <tr key={e.id} className="border-b last:border-0 hover:bg-muted/20 transition-colors">
                            <td className="p-3 text-xs">{formatDate(e.paymentDate, locale)}</td>
                            <td className="p-3 text-center">
                              <Badge variant="secondary" className={`text-[10px] ${dirColor}`}>{dirLabel}</Badge>
                            </td>
                            <td className="p-3">{e.counterpartyName}</td>
                            <td className="p-3 text-xs text-muted-foreground">{categoryText(e.category)}</td>
                            <td className={`p-3 text-right font-medium tabular-nums ${e.direction === "incoming" ? "text-green-700" : "text-red-700"}`}>
                              {e.direction === "incoming" ? "+" : "−"}{fmt(e.amount)} {e.currency}
                            </td>
                            <td className="p-3 text-xs text-muted-foreground">{SOURCE_WORDS.includes(e.sourceType) ? t(`registrySource.${e.sourceType}`) : e.sourceType.replace(/_/g, " ")}</td>
                            <td className="p-3 text-xs text-muted-foreground max-w-[200px] truncate">{e.about ? t(`registryAbout.${e.about.kind}`, { number: e.about.number }) : e.description || "—"}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {registryData.total > 50 && (
                  <div className="flex items-center justify-between p-3 border-t">
                    <span className="text-xs text-muted-foreground">
                      {t("pagination", { from: (registryPage - 1) * 50 + 1, to: Math.min(registryPage * 50, registryData.total), total: registryData.total })}
                    </span>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={registryPage <= 1} onClick={() => setRegistryPage((p) => p - 1)}>
                        {t("prev")}
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={registryPage * 50 >= registryData.total} onClick={() => setRegistryPage((p) => p + 1)}>
                        {t("next")}
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Bank Accounts */}
        <TabsContent value="bank-accounts">
          <BankAccountsManager />
        </TabsContent>
      </Tabs>
    </div>
  )
}
