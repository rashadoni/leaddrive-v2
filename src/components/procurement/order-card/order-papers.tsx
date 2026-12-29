"use client"

/**
 * What was ordered, what has arrived, what is billed and paid — side by side, with one thing to do about each. The goods are
 * documents of «Склад», the bills — payments of «Финансы»: a part whose module this person does not have is not drawn.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, Check, ChevronRight, FileUp, Loader2, PackageCheck } from "lucide-react"
import { toast } from "sonner"
import { Picture } from "@/components/erp/work-parts"
import { Block, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import type { Receiving } from "@/lib/procurement/stock-receipt"
import { cn } from "@/lib/utils"
import type { OrderDetail } from "./model"

type Problem = "currency" | "supplier" | "over" | "early"
/** The answer of `/api/finance/payables/orders/<id>`: read over the wire, «Finance» is another line. */
export interface OrderMoney {
  order: { currency: string; ordered: number; received: number; billed: number; paid: number }
  bills: { id: string; number: string; day: string; total: number; paid: number; currency: string; status: string; problem: Problem | null; excess: number; blocked: boolean }[]
  likely: { kind: "bill" | "eqaime"; id: string; number: string; day: string; total: number; currency: string }[]
}

export function useOrderMoney(id: string, on: boolean, version: unknown): [OrderMoney | null, () => void] {
  const [money, setMoney] = useState<OrderMoney | null>(null)
  const reads = useRef(0)
  const read = useCallback(() => {
    if (!on) return
    const mine = ++reads.current
    fetch(`/api/finance/payables/orders/${id}`).then(async (res) => (res.ok ? ((await res.json()) as { data: OrderMoney }).data : null)).then((data) => { if (data && mine === reads.current) setMoney(data) }, () => {})
  }, [id, on])
  // `version`: goods marked as arrived change what a bill agrees with.
  useEffect(() => { read() }, [read, version])
  return [money, read]
}

function Meter({ picture, name, value, of, share, bad, testId }: { picture: string; name: string; value: string; of?: string; share: number; bad?: boolean; testId: string }) {
  return (
    <div className="grid content-start gap-2 rounded-2xl bg-muted/60 p-3.5" data-testid={testId}>
      <span className="flex items-center gap-3"><Picture name={picture} /><span className="min-w-0"><span className="block text-sm text-muted-foreground">{name}</span><b className="block text-[19px] leading-tight tabular-nums [overflow-wrap:anywhere]">{value}</b></span></span>
      <span aria-hidden className="block h-2.5 overflow-hidden rounded-full bg-foreground/10"><i className={cn("block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", bad ? "bg-red-600" : "bg-emerald-600")} style={{ width: `${Math.max(0, Math.min(100, share * 100))}%` }} /></span>
      {of && <span className="text-sm text-muted-foreground">{of}</span>}
    </div>
  )
}

export function OrderPapers({ order, receiving, money, seesPrices, mayBill, receiveAbove, onToWarehouse, onChanged }: {
  order: OrderDetail; receiving: (Receiving & { mayWrite: boolean }) | null; money: OrderMoney | null; seesPrices: boolean; mayBill: boolean; /** The band offers it already. */ receiveAbove: boolean; onToWarehouse: () => void; onChanged: () => void
}) {
  const t = useTranslations("procurement.orderPapers")
  const locale = useLocale()
  const { day } = useCardDays()
  const [tying, setTying] = useState<string | null>(null)
  if (["draft", "pending_approval", "rejected", "cancelled"].includes(order.status)) return null
  if (!receiving && !money) return null

  const sum = (value: number, currency = order.currency) => sumText(value, currency, locale)
  const ordered = Number(order.totalAmount ?? 0), arrived = order.items.reduce((all, item) => all + Number(item.receivedQuantity) * Number(item.unitPrice ?? 0), 0)
  const share = order.items.length ? order.items.reduce((all, item) => all + Math.min(1, Number(item.receivedQuantity) / Math.max(Number(item.quantity), 0.0001)), 0) / order.items.length : 0
  const whole = order.items.filter((item) => Number(item.receivedQuantity) >= Number(item.quantity)).length
  const stopped = money?.bills.find((bill) => bill.blocked && !["paid", "draft"].includes(bill.status))
  const agrees = money && money.bills.length > 0 && !money.bills.some((bill) => bill.problem)
  const tie = async (one: OrderMoney["likely"][number]) => {
    setTying(one.id)
    try {
      const res = await fetch(`/api/finance/payables/${one.id}/order`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: order.id }) })
      if (!res.ok) throw new Error(String(res.status))
      toast.success(t("tied")); onChanged()
    } catch { toast.error(t("failed")) } finally { setTying(null) }
  }
  const canReceive = !receiveAbove && receiving?.mayWrite && !receiving.refusal && receiving.lines.length > 0

  return (
    <Block title={t("title")} testId="order-papers">
      <div className={cn("grid gap-2.5", money && seesPrices ? "@[560px]:grid-cols-3" : "")}>
        <Meter testId="papers-goods" picture="warehouse/receive" name={t("arrived")} value={seesPrices && ordered > 0 ? sum(arrived) : `${whole} / ${order.items.length}`} of={seesPrices && ordered > 0 ? t("ofSum", { sum: sum(ordered) }) : t("lines")} share={share} />
        {money && seesPrices && <>
          <Meter testId="papers-billed" picture="warehouse/eqaime" name={t("billed")} value={money.bills.length ? sum(money.order.billed, money.order.currency) : t("noBill")} of={money.bills.length ? t("ofSum", { sum: sum(ordered) }) : t("noBillText")} share={ordered > 0 ? money.order.billed / ordered : 0} bad={Boolean(stopped)} />
          <Meter testId="papers-paid" picture="accounting/pay" name={t("paid")} value={sum(money.order.paid, money.order.currency)} of={money.bills.length ? t("ofBilled", { sum: sum(money.order.billed, money.order.currency) }) : undefined} share={money.order.billed > 0 ? money.order.paid / money.order.billed : 0} />
        </>}
      </div>

      {agrees && <p className="mt-3 flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300" data-testid="papers-agree"><Check className="h-5 w-5 shrink-0" aria-hidden />{t("agree")}</p>}
      {stopped && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-red-50 p-3.5 dark:bg-red-500/10" role="status" data-testid="papers-stopped">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-700 dark:text-red-400" aria-hidden />
          <p className="min-w-0 flex-1 basis-60"><b className="block">{t(`problem.${stopped.problem!}`, { sum: sum(stopped.excess, stopped.currency), number: stopped.number })}</b><span className="text-sm text-muted-foreground">{t("stoppedText")}</span></p>
          <Button asChild variant="outline" className="min-h-11 rounded-xl"><Link href={`/finance/pay/bill-${stopped.id}`} data-testid="papers-open-stopped">{t("decide")}<ChevronRight className="ml-1 h-4 w-4" /></Link></Button>
        </div>
      )}

      {receiving && receiving.documents.length > 0 && <Papers title={t("documents")}>{receiving.documents.map((one) => <Paper key={one.id} href={`/warehouse/receipts/${one.id}`} name={one.number} text={[day(one.date), t(`document.${one.state}`)].join(", ")} good={one.state === "posted"} testId={`papers-document-${one.id}`} />)}</Papers>}
      {money && money.bills.length > 0 && seesPrices && <Papers title={t("bills")}>{money.bills.map((bill) => <Paper key={bill.id} href={`/finance/pay/bill-${bill.id}`} name={bill.number} text={[day(bill.day), t(bill.status === "paid" ? "bill.paid" : bill.blocked ? "bill.stopped" : "bill.toPay")].join(", ")} side={sum(bill.total, bill.currency)} good={bill.status === "paid"} bad={bill.blocked && bill.status !== "paid"} testId={`papers-bill-${bill.id}`} />)}</Papers>}

      {mayBill && money && money.likely.length > 0 && (
        <div className="mt-4" data-testid="papers-likely">
          <p className="text-sm font-semibold text-muted-foreground">{t("likely")}</p>
          <ul className="mt-1 divide-y">
            {money.likely.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1 basis-44"><b className="block [overflow-wrap:anywhere]">{one.number}</b><span className="text-sm text-muted-foreground">{t(one.kind === "eqaime" ? "eqaime" : "written")}, {day(one.day)}, {sum(one.total, one.currency)}</span></span>
                {one.kind === "eqaime" ? <Button asChild variant="outline" className="min-h-11 rounded-xl"><Link href={`/finance/pay/new?of=eqaime-${one.id}&order=${order.id}`} data-testid={`papers-take-${one.id}`}>{t("take")}</Link></Button>
                  : <Button variant="outline" className="min-h-11 rounded-xl" disabled={tying !== null} data-testid={`papers-take-${one.id}`} onClick={() => void tie(one)}>{tying === one.id && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{t("belongs")}</Button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(canReceive || mayBill) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {canReceive && <Button className="min-h-11 rounded-xl max-[480px]:w-full" variant="outline" data-testid="papers-receive" onClick={onToWarehouse}><PackageCheck className="mr-2 h-4 w-4" />{t("toWarehouse")}</Button>}
          {mayBill && money && <Button asChild variant="outline" className="min-h-11 rounded-xl max-[480px]:w-full"><Link href={`/finance/pay/new?order=${order.id}`} data-testid="papers-new-bill"><FileUp className="mr-2 h-4 w-4" />{t("addBill")}</Link></Button>}
        </div>
      )}
      {receiving?.refusal === "CURRENCY" && receiving.mayWrite && <p className="mt-3 text-sm text-muted-foreground">{t("currencyText")}</p>}
    </Block>
  )
}

const Papers = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="mt-4"><p className="text-sm font-semibold text-muted-foreground">{title}</p><ul className="mt-1 divide-y">{children}</ul></div>
function Paper({ href, name, text, side, good, bad, testId }: { href: string; name: string; text: string; side?: string; good?: boolean; bad?: boolean; testId: string }) {
  return (
    <li><Link href={href} data-testid={testId} className="flex min-h-12 items-center gap-3 rounded-lg py-2 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 flex-1"><b className="block [overflow-wrap:anywhere]">{name}</b><span className={cn("text-sm", bad ? "font-semibold text-red-700 dark:text-red-400" : good ? "text-emerald-800 dark:text-emerald-300" : "text-muted-foreground")}>{text}</span></span>
      {side && <b className="shrink-0 tabular-nums">{side}</b>}<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link></li>
  )
}
