"use client"

import { useTranslations } from "next-intl"
import { useWorkshopText } from "@/components/manufacturing/workshop"
import type { WorkshopOrder } from "@/components/manufacturing/types"

/** The plan of an order in money: what it is made of, what stays. The route sends it only to those who see costs. */
export function OrderCost({ cost, actualMinutes, spent = 0 }: { cost: NonNullable<WorkshopOrder["cost"]>; actualMinutes: number; /** Written off the warehouse for it, in manats. */ spent?: number }) {
  const t = useTranslations("manufacturing.cost")
  const say = useWorkshopText()
  const { plan, revenue, profit, currency, hourlyRate } = cost
  const share = (value: number) => `${Math.max(0, (value / (revenue as number)) * 100).toFixed(1)}%`
  const row = (label: React.ReactNode, planned: string, actual?: React.ReactNode, strong?: boolean) => (
    <tr className={strong ? "border-t-2 font-bold" : "border-t"}>
      <th scope="row" className={`px-3 py-3 text-left sm:px-4 ${strong ? "font-bold" : "font-medium"}`}>{label}</th>
      <td className="px-2 py-3 text-right tabular-nums sm:px-4">{planned}</td>
      <td className="px-3 py-3 text-right tabular-nums text-muted-foreground sm:px-4">{actual}</td>
    </tr>
  )
  return (
    <div>
      {profit && (
        <div className="border-b p-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><p className="text-sm text-muted-foreground">{profit.amount < 0 ? t("loss") : t("profit")}</p><b className="text-2xl tabular-nums tracking-tight">{say.money(profit.amount, currency)}</b></div>
            <p className="text-sm text-muted-foreground">{t("ofPrice", { pct: profit.pct })}</p>
          </div>
          {profit.amount >= 0 && plan.work !== null && (
            <>
              <div className="mt-3 flex h-3 overflow-hidden rounded-full" aria-hidden>
                <i style={{ width: share(plan.materials) }} className="bg-[#c48a55]" /><i style={{ width: share(plan.work) }} className="bg-[#2c4a63] dark:bg-[#6d93b3]" /><i className="flex-1 bg-emerald-600" />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]" aria-hidden>
                {[["bg-[#c48a55]", t("materials")], ["bg-[#2c4a63] dark:bg-[#6d93b3]", t("work")], ["bg-emerald-600", t("profit")]].map(([tint, label]) => <span key={label} className="inline-flex items-center gap-1.5"><i className={`size-2.5 rounded-full ${tint}`} />{label}</span>)}
              </div>
            </>
          )}
        </div>
      )}
      <table className="w-full text-sm">
        <thead><tr className="text-muted-foreground"><th /><th className="px-2 py-2 text-right font-medium sm:px-4">{t("plan")}</th><th className="px-2 py-2 text-right font-medium sm:px-4">{t("fact")}</th></tr></thead>
        <tbody>
          {row(t("materials"), say.money(plan.materials, currency), spent > 0 && currency === "AZN" ? say.money(spent, currency) : t("afterWarehouse"))}
          {row(<>{t("work")}<span className="block text-[13px] font-normal text-muted-foreground">{say.time(plan.minutes)}{hourlyRate !== null && ` × ${say.money(hourlyRate, currency)}`}</span></>, say.money(plan.work, currency), actualMinutes > 0 && cost.actualWork !== null ? <span className="text-foreground">{say.money(cost.actualWork, currency)}</span> : "—")}
          {row(t("total"), say.money(plan.total, currency), null, true)}
          {row(t("revenue"), say.money(revenue, currency))}
        </tbody>
      </table>
      <div className="space-y-1 border-t px-4 py-3 text-[13px] text-muted-foreground">
        {hourlyRate === null && <p>{t("noRate")}</p>}
        {plan.unpriced > 0 && <p>{t("unpriced", { count: plan.unpriced })}</p>}
        {revenue === null && <p>{t("noRevenue")}</p>}
        <p>{t("whoSees")}</p>
      </div>
    </div>
  )
}
