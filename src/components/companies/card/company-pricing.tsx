"use client"

/** The company's price profile: its services by category and what was sold on top. Moved here as it was. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { PANEL } from "@/components/invoices/board/kit"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

/* eslint-disable @typescript-eslint/no-explicit-any -- the profile comes as the pricing API builds it */
export function CompanyPricing({ profile, sales }: { profile: any; sales: any[] }) {
  const t = useTranslations("companies")
  const tc = useTranslations("common")
  const locale = useLocale()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          [t("pricingCode"), profile.companyCode],
          [t("pricingGroup"), profile.group?.name || "—"],
          [t("pricingMonthly"), `${profile.monthlyTotal?.toLocaleString(locale, { maximumFractionDigits: 2 })} ₼`],
          [t("pricingAnnual"), `${profile.annualTotal?.toLocaleString(locale, { maximumFractionDigits: 2 })} ₼`],
        ].map(([label, value]) => (
          <Card key={label} className={cn(PANEL, "border-0")}>
            <CardContent className="pt-5 pb-5">
              <div className="text-xs text-muted-foreground mb-1">{label}</div>
              <div className="text-lg font-bold">{value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className={cn(PANEL, "border-0")}>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t("pricingServices")}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {(profile.categories || []).map((pc: any) => {
            const isExpanded = expanded.has(pc.id)
            return (
              <div key={pc.id} className="border border-border rounded-lg">
                <button
                  onClick={() => {
                    const next = new Set(expanded)
                    if (next.has(pc.id)) next.delete(pc.id); else next.add(pc.id)
                    setExpanded(next)
                  }}
                  className="w-full flex items-center justify-between p-3 hover:bg-muted/50"
                >
                  <div className="flex items-center gap-2">
                    {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <span className="text-sm font-medium">{pc.category?.name || "—"}</span>
                    <span className="text-xs text-muted-foreground">({pc.services?.length || 0} {t("pricingServices_count")})</span>
                  </div>
                  <span className="text-sm font-mono font-medium text-green-600">{pc.total?.toLocaleString(locale, { maximumFractionDigits: 2 })} ₼</span>
                </button>
                {isExpanded && pc.services?.length > 0 && (
                  <div className="overflow-x-auto px-3 pb-3">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-muted-foreground text-xs">
                          <th className="text-left pb-1">{tc("service")}</th>
                          <th className="text-center pb-1 w-24">{tc("unit")}</th>
                          <th className="text-center pb-1 w-16">{tc("qty")}</th>
                          <th className="text-right pb-1 w-24">{tc("price")}</th>
                          <th className="text-right pb-1 w-24">{tc("total")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pc.services.map((svc: any) => (
                          <tr key={svc.id} className="border-t border-border">
                            <td className="py-1.5">{svc.name}</td>
                            <td className="py-1.5 text-center text-xs text-muted-foreground">{svc.unit}</td>
                            <td className="py-1.5 text-center font-mono">{svc.qty}</td>
                            <td className="py-1.5 text-right font-mono">{svc.price?.toLocaleString(locale, { maximumFractionDigits: 2 })} ₼</td>
                            <td className="py-1.5 text-right font-mono font-medium">{svc.total?.toLocaleString(locale, { maximumFractionDigits: 2 })} ₼</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}
          {(profile.categories || []).length === 0 && (
            <div className="text-sm text-muted-foreground text-center py-4">{t("noCategories")}</div>
          )}
        </CardContent>
      </Card>

      {sales.length > 0 && (
        <Card className={cn(PANEL, "border-0")}>
          <CardHeader className="pb-3"><CardTitle className="text-base">{t("upsells")} ({sales.length})</CardTitle></CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="pb-2 pr-4">{tc("type")}</th>
                  <th className="pb-2 pr-4">{tc("name")}</th>
                  <th className="pb-2 pr-4 text-right">{tc("total")}</th>
                  <th className="pb-2 pr-4">{tc("date")}</th>
                  <th className="pb-2">{tc("status")}</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale: any) => (
                  <tr key={sale.id} className="border-b border-border last:border-0">
                    <td className="py-2 pr-4">
                      <Badge className={sale.type === "recurring" ? "bg-green-100 text-green-800" : "bg-blue-100 text-blue-800"}>
                        {sale.type === "recurring" ? t("recurring") : t("oneTime")}
                      </Badge>
                    </td>
                    <td className="py-2 pr-4">{sale.name}</td>
                    <td className="py-2 pr-4 text-right font-mono font-medium">{sale.total?.toLocaleString(locale, { maximumFractionDigits: 2 })} ₼</td>
                    <td className="py-2 pr-4 text-xs">{sale.effectiveDate ? formatDate(sale.effectiveDate, locale) : "—"}</td>
                    <td className="py-2">
                      <Badge variant="outline" className={sale.status === "active" ? "text-green-600 border-green-300" : "text-muted-foreground border-border"}>
                        {sale.status === "active" ? t("saleActive") : sale.status === "cancelled" ? t("saleCancelled") : t("saleCompleted")}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
