"use client"

/** «Настройка поддержания запасов» as a list of the program (ERP card 047c): every item that leaves, with what the count is made of. */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { addressOf, type SupplyAnswer } from "@/components/erp/supply"
import { withUnit } from "@/components/erp/production-parts"
import { BLOCK, Tag } from "@/components/erp/work-parts"
import { cn } from "@/lib/utils"

const TONE = { now: "bad", soon: "hot", coming: "plain", enough: "good" } as const
const HEADS = ["item", "held", "coming", "daily", "lasts", "lead", "keep", "least", "most", "order", "supplier", "group"] as const
export function SupplySheet({ shelf, fresh, organization, busy, onMore }: { shelf: SupplyAnswer; fresh: boolean; organization: string; busy: boolean; onMore: () => void }) {
  const t = useTranslations("erpWork.supply.sheet")
  const names = useTranslations("erpWork.supply.groups")
  const number = (quantity: string) => (quantity === "0.000" ? "—" : withUnit(quantity, ""))
  return (
    <section className={cn(BLOCK, !fresh && "opacity-60")} data-testid="supply-sheet">
      <h2 className="mb-3 text-lg font-bold">{t("title")}</h2>
      {!shelf.items.length ? <p className="text-muted-foreground">{t("none")}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[68rem] text-sm tabular-nums">
            <thead><tr className="border-b text-left align-bottom text-muted-foreground">{HEADS.map((head, index) => <th key={head} scope="col" className={cn("px-2.5 py-2 font-semibold", index > 0 && index < 10 && "text-right")}>{t(`heads.${head}`)}</th>)}</tr></thead>
            <tbody>
              {shelf.items.map((one) => (
                <tr key={one.id} className="border-b last:border-0" data-testid={`sheet-${one.id}`}>
                  <th scope="row" className="px-2.5 py-2 text-left font-semibold"><Link href={addressOf(one.id, organization)} className="hover:underline">{one.name}</Link>{one.unit && <span className="font-normal text-muted-foreground">, {one.unit}</span>}</th>
                  <td className="px-2.5 py-2 text-right">{withUnit(one.held, "")}</td>
                  <td className="px-2.5 py-2 text-right">{one.coming.length ? one.coming.map((part) => withUnit(part.quantity, "")).join(" + ") : "—"}</td>
                  <td className="px-2.5 py-2 text-right">{number(one.daily)}</td>
                  <td className={cn("px-2.5 py-2 text-right", one.empty > 0 && "font-bold text-red-700 dark:text-red-300")}>{one.lasts ?? "—"}</td>
                  <td className="px-2.5 py-2 text-right">{one.leadDays}</td>
                  <td className="px-2.5 py-2 text-right">{one.own ? "—" : one.keepDays}</td>
                  <td className="px-2.5 py-2 text-right">{withUnit(one.least, "")}</td>
                  <td className="px-2.5 py-2 text-right">{withUnit(one.most, "")}</td>
                  <td className="px-2.5 py-2 text-right font-bold">{number(one.order)}</td>
                  <td className="px-2.5 py-2">{one.supplier || "—"}</td>
                  <td className="px-2.5 py-2"><Tag tone={TONE[one.group]}>{names(`${one.group}.name`)}</Tag></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shelf.more && fresh && <Button variant="outline" className="mt-3 min-h-11" disabled={busy} onClick={onMore}>{t("more")}</Button>}
    </section>
  )
}
