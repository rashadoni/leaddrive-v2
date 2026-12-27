"use client"

import { SetupHelperInvite } from "@/components/setup-helper/setup-helper-invite"
import { useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FinanceDashboard } from "@/components/finance/finance-dashboard"
import { BankDashboard } from "@/components/finance/bank-dashboard"
import { FundManager } from "@/components/finance/fund-manager"
import { PaymentsDashboard } from "@/components/finance/payments-dashboard"
import { EQaimeDashboard } from "@/components/finance/e-qaime-dashboard"
import { VatDashboard } from "@/components/finance/vat-dashboard"
import { orgFromSession } from "@/lib/nav-items"
import { VAT_FEATURE } from "@/lib/finance/vat/types"
import { LayoutDashboard, PiggyBank, Banknote, FileSpreadsheet, Landmark, Receipt } from "lucide-react"
import { ArrowLeft } from "lucide-react"
import { FinancePanel } from "@/components/finance/finance-panel"
import { DidYouKnow } from "@/components/did-you-know"
import { HelpButton } from "@/components/help/help-button"
import { TourReplayButton } from "@/components/tour/tour-replay-button"

/** Who owes and for how long, with the invoices one press away (src/components/invoices/board). */
const DEBTORS = "/invoices?view=customers"

/**
 * Sections that are screens of their own since 2026-12-27; notices, saved links and the panel still name them by their old
 * address: «Дебиторка» is a view of «Счета», the suppliers' bills and the payment orders are «Biz ödəyirik».
 */
function movedTo(params: URLSearchParams): string | null {
  const [tab, view] = [params.get("tab"), params.get("view")]
  if (tab === "receivables") return DEBTORS
  if (tab === "payables") return params.get("job") === "bill-file" ? "/finance/pay/new?read=1" : params.get("billId") ? `/finance/pay/bill-${params.get("billId")}` : "/finance/pay"
  if (tab === "payments" && params.get("paymentOrderId")) return `/finance/pay/order-${params.get("paymentOrderId")}`
  return tab === "orders" || (tab === "payments" && view === "orders") ? "/finance/pay" : null
}

/**
 * «Finance» opens on its panel (owner 2026-12-21: «панель сделай как все модули»); a section is `?tab=<section>`, as
 * the links of notices and of other pages always wrote it. The address is the only state: «Back» returns to the panel.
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
    { value: "overview", label: t("tabOverview"), icon: LayoutDashboard },
    { value: "bank", label: t("tabBank"), icon: Landmark },
    { value: "funds", label: t("tabFunds"), icon: PiggyBank },
    { value: "payments", label: t("tabPayments"), icon: Banknote },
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

  return (
    <div className="flex-1 space-y-6 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">{tn("finance")} {!section && <TourReplayButton tourId="finance" />}<HelpButton slug={section === "bank" ? "finance-bank" : "finance-overview"} variant="label" /></h1>
      </div>

      {!section ? (
        <>
          <DidYouKnow page="finance" className="mb-4" />
          <SetupHelperInvite home="finance" className="mb-5" />
          <FinancePanel onOpen={open} />
        </>
      ) : (
        <Tabs value={section} onValueChange={open} className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={() => open(null)} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground" data-testid="finance-back">
              <ArrowLeft className="h-4 w-4" />{tp("back")}
            </button>
            <TabsList>
              {TABS.map(({ value, label, icon: Icon }) => (
                <TabsTrigger key={value} value={value} className="gap-1.5">
                  <Icon className="w-4 h-4" />
                  {/* In words on a phone too: seven bare signs in a row said nothing. */}
                  <span>{label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <TabsContent value="overview"><FinanceDashboard /></TabsContent>
          <TabsContent value="bank"><BankDashboard /></TabsContent>
          <TabsContent value="funds"><FundManager /></TabsContent>
          <TabsContent value="payments"><PaymentsDashboard /></TabsContent>
          <TabsContent value="e-qaime"><EQaimeDashboard /></TabsContent>
          {vatOn && <TabsContent value="vat"><VatDashboard onOpenTab={open} /></TabsContent>}
        </Tabs>
      )}
    </div>
  )
}
