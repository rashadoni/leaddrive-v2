"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FinanceDashboard } from "@/components/finance/finance-dashboard"
import { ARDashboard } from "@/components/finance/ar-dashboard"
import { APDashboard } from "@/components/finance/ap-dashboard"
import { BankDashboard } from "@/components/finance/bank-dashboard"
import { FundManager } from "@/components/finance/fund-manager"
import { PaymentsDashboard } from "@/components/finance/payments-dashboard"
import { EQaimeDashboard } from "@/components/finance/e-qaime-dashboard"
import { VatDashboard } from "@/components/finance/vat-dashboard"
import { orgFromSession } from "@/lib/nav-items"
import { VAT_FEATURE } from "@/lib/finance/vat/types"
import { LayoutDashboard, FileText, CreditCard, PiggyBank, Banknote, FileSpreadsheet, Landmark, Receipt } from "lucide-react"
import { DidYouKnow } from "@/components/did-you-know"
import { HelpButton } from "@/components/help/help-button"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"

export default function FinancePage() {
  const t = useTranslations("finance.dash")
  const tn = useTranslations("nav")
  const searchParams = useSearchParams()
  useAutoTour("finance")
  const initialTab = searchParams.get("tab") || "overview"
  const [activeTab, setActiveTab] = useState(initialTab)
  const { data: session } = useSession()
  const vatOn = orgFromSession(session?.user).modules?.[VAT_FEATURE] === true

  const TABS = [
    { value: "overview", label: t("tabOverview"), icon: LayoutDashboard },
    { value: "receivables", label: t("tabAR"), icon: FileText },
    { value: "payables", label: t("tabAP"), icon: CreditCard },
    { value: "bank", label: t("tabBank"), icon: Landmark },
    { value: "funds", label: t("tabFunds"), icon: PiggyBank },
    { value: "payments", label: t("tabPayments"), icon: Banknote },
    { value: "e-qaime", label: t("tabEqaime"), icon: FileSpreadsheet },
    ...(vatOn ? [{ value: "vat", label: t("tabVat"), icon: Receipt }] : []),
  ]

  return (
    <div className="flex-1 space-y-6 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">{tn("finance")} <TourReplayButton tourId="finance" /><HelpButton slug={activeTab === "payables" ? "finance-bills" : activeTab === "bank" ? "finance-bank" : "finance-overview"} variant="label" /></h1>
      </div>
      <DidYouKnow page="finance" className="mb-4" />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList data-tour-id="finance-tabs">
          {TABS.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value} className="gap-1.5">
              <Icon className="w-4 h-4" />
              <span className="hidden sm:inline">{label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" data-tour-id="finance-overview">
          <FinanceDashboard />
        </TabsContent>

        <TabsContent value="receivables" data-tour-id="finance-ar">
          <ARDashboard />
        </TabsContent>

        <TabsContent value="payables">
          <APDashboard />
        </TabsContent>

        <TabsContent value="bank">
          <BankDashboard />
        </TabsContent>

        <TabsContent value="funds">
          <FundManager />
        </TabsContent>

        <TabsContent value="payments">
          <PaymentsDashboard />
        </TabsContent>

        <TabsContent value="e-qaime">
          <EQaimeDashboard />
        </TabsContent>

        {vatOn && (
          <TabsContent value="vat">
            <VatDashboard onOpenTab={setActiveTab} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}
