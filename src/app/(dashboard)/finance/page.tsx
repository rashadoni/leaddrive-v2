"use client"

import { useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ArrowLeft, FileSpreadsheet, PiggyBank, Receipt } from "lucide-react"
import { EQaimeDashboard } from "@/components/finance/e-qaime-dashboard"
import { FundManager } from "@/components/finance/fund-manager"
import { FinancePanel } from "@/components/finance/panel/finance-panel"
import { VatDashboard } from "@/components/finance/vat-dashboard"
import { HelpButton } from "@/components/help/help-button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { VAT_FEATURE } from "@/lib/finance/vat/types"
import { orgFromSession } from "@/lib/nav-items"

/**
 * Sections that are screens of their own since 2026-12-27; notices, saved links and other pages still name them by their
 * old address: «Дебиторка» is a view of «Счета», the suppliers' bills and the payment orders are «Biz ödəyirik», the
 * payments and the accounts are «Bank», and the overview is the panel itself.
 */
function movedTo(params: URLSearchParams): string | null {
  const [tab, view, job] = [params.get("tab"), params.get("view"), params.get("job")]
  if (tab === "receivables") return "/invoices?view=customers"
  if (tab === "payables") return job === "bill-file" ? "/finance/pay/new?read=1" : params.get("billId") ? `/finance/pay/bill-${params.get("billId")}` : "/finance/pay"
  if (tab === "payments" && params.get("paymentOrderId")) return `/finance/pay/order-${params.get("paymentOrderId")}`
  if (tab === "orders" || (tab === "payments" && view === "orders")) return "/finance/pay"
  if (tab === "payments") return `/finance/bank?view=${view === "bank-accounts" ? "accounts" : "money"}`
  if (tab === "bank") return `/finance/bank${job ? `?job=${job}` : ""}`
  return tab === "overview" ? "/finance" : null
}

/**
 * «Finance» opens on its panel; a section kept as a tab is `?tab=<section>`. The address is the only state: «Back» returns
 * to the panel.
 */
export default function FinancePage() {
  const t = useTranslations("finance.dash")
  const tp = useTranslations("finance.panel")
  const tn = useTranslations("nav")
  const searchParams = useSearchParams()
  const router = useRouter()
  const { data: session } = useSession()
  const vatOn = orgFromSession(session?.user).modules?.[VAT_FEATURE] === true

  const TABS = [
    { value: "funds", label: t("tabFunds"), icon: PiggyBank },
    { value: "e-qaime", label: t("tabEqaime"), icon: FileSpreadsheet },
    ...(vatOn ? [{ value: "vat", label: t("tabVat"), icon: Receipt }] : []),
  ]
  const asked = searchParams.get("tab")
  const section = TABS.some((tab) => tab.value === asked) ? asked : null
  const moved = movedTo(new URLSearchParams(searchParams.toString()))
  useEffect(() => { if (moved) router.replace(moved) }, [moved, router])
  // A plain entry of the history (`null` state) is what `useSearchParams` follows without asking the server for the page.
  const open = (value: string | null) => {
    const away = value && movedTo(new URLSearchParams({ tab: value }))
    if (away) return router.push(away)
    window.history.pushState(null, "", value ? `/finance?tab=${value}` : "/finance")
    window.scrollTo?.(0, 0)
  }

  if (!section) return <FinancePanel />
  return (
    <div className="flex-1 space-y-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">{tn("finance")} <HelpButton slug="finance-overview" variant="label" /></h1>
      <Tabs value={section} onValueChange={open} className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" onClick={() => open(null)} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground" data-testid="finance-back">
            <ArrowLeft className="h-4 w-4" />{tp("back")}
          </button>
          <TabsList>
            {TABS.map(({ value, label, icon: Icon }) => <TabsTrigger key={value} value={value} className="gap-1.5"><Icon className="h-4 w-4" /><span>{label}</span></TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value="funds"><FundManager /></TabsContent>
        <TabsContent value="e-qaime"><EQaimeDashboard /></TabsContent>
        {vatOn && <TabsContent value="vat"><VatDashboard onOpenTab={open} /></TabsContent>}
      </Tabs>
    </div>
  )
}
