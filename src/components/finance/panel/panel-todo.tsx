"use client"

/** «Bu gün sizi gözləyir»: a row a kind of work, a button a row. However much there is, the block stays this size. */
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { PANEL, sumText } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { Sum, TodoItem } from "@/lib/finance/panel-types"
import { cn } from "@/lib/utils"

const ICON: Record<TodoItem["kind"], string> = { bank: "/icons/accounting/bank.svg", late: "/icons/accounting/in.svg", pay: "/icons/accounting/pay.svg", agree: "/icons/kabinet/approvals.svg", vat: "/icons/accounting/vatacc.svg", take: "/icons/modules/accounting.svg" }

export function PanelTodo({ todo, canWrite, director }: { todo: readonly TodoItem[]; canWrite: boolean; director: boolean }) {
  const t = useTranslations("finance.panel.todo")
  const locale = useLocale()
  const sums = (list: readonly Sum[]) => list.map((one) => sumText(one.amount, one.currency, locale)).join(" + ")
  const about = (item: { count: number; sums: Sum[]; top: string | null }) => (!item.top ? sums(item.sums) : t(item.count > 1 ? "lateText" : "lateOne", { sum: sums(item.sums), name: item.top }))
  const said = (item: TodoItem): { title: string; text: string; act: string; href: string } => {
    switch (item.kind) {
      case "bank": return { title: t("bank", { count: item.count }), text: item.sure > 0 ? t("bankFound", { sure: item.sure }) : t("bankAsk"), act: t(canWrite ? "check" : "see"), href: `/finance/bank?view=questions${canWrite && item.sure > 0 ? "&check=1" : ""}` }
      case "late": return { title: t("late", { count: item.count }), text: about(item), act: t(canWrite ? "remind" : "see"), href: "/invoices?group=late" }
      case "pay": return { title: item.late > 0 ? t("payLate", { count: item.late }) : t("payDue", { count: item.count }), text: about({ ...item, count: item.late || item.count }), act: t(canWrite ? "pay" : "see"), href: `/finance/pay${item.late > 0 ? "?group=late" : ""}` }
      case "agree": return { title: t("agree", { count: item.count }), text: about(item), act: t(director ? "see" : "open"), href: "/finance/pay?group=ask" }
      case "take": return { title: t("take", { count: item.count }), text: t("takeText", { sum: sums(item.sums) }), act: t("open"), href: `/finance/bank?view=money&side=take&period=${item.year}` }
      case "vat": return { title: t("vat", { count: item.count }), text: item.days > 0 ? t("vatDays", { days: item.days }) : t(item.days === 0 ? "vatToday" : "vatLate"), act: t(canWrite ? "answer" : "see"), href: "/finance?tab=vat" }
    }
  }

  if (todo.length === 0) {
    return (
      <section className={cn(PANEL, "flex items-center gap-4 p-5")} data-tour-id="finance-attention" data-testid="panel-calm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/documents/signed.svg" alt="" className="h-11 w-11" /><div><h2 className="text-[17px] font-bold tracking-tight">{t("calm")}</h2><p className="text-muted-foreground">{t("calmText")}</p></div>
      </section>
    )
  }
  return (
    <section className={cn(PANEL, "px-3 pb-2 pt-4 @[760px]:px-4")} data-tour-id="finance-attention" data-testid="panel-todo">
      <h2 className="px-1.5 pb-1 text-[18px] font-bold tracking-tight">{t("title")}</h2>
      <ul>
        {todo.map((item) => {
          const { title, text, act, href } = said(item)
          return (
            <li key={item.kind} data-testid={`todo-${item.kind}`} className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-x-3 border-t px-1.5 py-2.5 first:border-t-0 @[760px]:grid-cols-[42px_minmax(0,1fr)_138px] @[760px]:gap-x-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ICON[item.kind]} alt="" className="h-8 w-8 justify-self-center @[760px]:h-9 @[760px]:w-9" />
              <div className="min-w-0"><b className="block text-[15px] font-semibold leading-snug @[760px]:text-base">{title}</b><span className="block text-[14px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{text}</span></div>
              <Button asChild variant="outline" className="h-10 !rounded-xl px-3 text-[14.5px] @[760px]:w-full"><Link href={href}>{act}</Link></Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
