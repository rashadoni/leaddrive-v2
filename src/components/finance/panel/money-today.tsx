"use client"

/** The dark band: what is in the bank and in cash, what is owed both ways, and what is left if everybody pays. */
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Landmark, Upload } from "lucide-react"
import { dayText, HERO, LIGHT, sumText } from "@/components/invoices/board/kit"
import { cents } from "@/lib/finance/open-items"
import type { FinancePanel } from "@/lib/finance/panel-types"
import { cn } from "@/lib/utils"

const BAR = "absolute inset-y-0 rounded-full transition-[left,width] duration-500 motion-reduce:transition-none"
const OWED = "repeating-linear-gradient(-45deg,#7fd0a4 0 6px,#4f9f77 6px 10px)"

/** «−11 983 ₼»: whole sums without the zeros, so that three of them stand under each other. */
const short = (text: string) => text.replace(/[.,]00(?=\u00a0)/, "")

export function MoneyToday({ data, canWrite, onCurrency }: { data: FinancePanel; canWrite: boolean; onCurrency: (currency: string) => void }) {
  const t = useTranslations("finance.panel")
  const aside = useTranslations("setAside")
  const locale = useLocale()
  const money = (amount: number, currency = data.currency) => sumText(amount, currency, locale)
  const { cash, owed, owe } = data.figures
  const { on, unknown, desk } = data.statement
  const left = cash === null ? null : cents(cash + owed.total - owe.total)
  const start = Math.max(cash ?? 0, 0)
  const top = Math.max(start + owed.total, owe.total, 0.01)
  const pct = (value: number) => `${(Math.max(value, 0) / top) * 100}%`
  const label = t(`cash.${on && desk ? "both" : desk && !on ? "desk" : "bank"}`)

  const row = (id: "owed" | "owe", href: string, part: { total: number; late: number }, sign: string, bars: React.ReactNode) => (
    <Link href={href} data-testid={`today-${id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 rounded-2xl px-3 pb-2.5 pt-2 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">
      <span><b className="block text-[15.5px] font-semibold leading-snug">{t(id)}</b><small className="block text-[13.5px] leading-snug text-[#dcc9ba]">{part.late > 0 ? t("late", { sum: money(part.late) }) : t("fine")}</small></span>
      <strong className="whitespace-nowrap text-[18px] font-bold tracking-tight tabular-nums @[1010px]:text-[19px]">{part.total > 0 ? sign : ""}{short(money(part.total))}</strong>
      <i aria-hidden className="relative col-span-2 h-[11px] overflow-hidden rounded-full bg-white/[0.08]">{bars}</i>
    </Link>
  )

  return (
    <section className={HERO} data-tour-id="finance-figures" data-testid="money-today">
      <div className="grid gap-5 p-4 @[760px]:p-7 @[860px]:grid-cols-2 @[860px]:gap-7">
        <div className="flex flex-col items-start justify-center gap-2">
          <p className="text-[#dcc9ba]">{label}</p>
          {cash === null
            ? <h2 className="text-balance text-[30px] font-bold leading-tight tracking-tight @[760px]:text-[36px]" data-testid="today-cash">{t("cash.none")}</h2>
            : <strong className={cn("whitespace-nowrap text-[38px] font-bold leading-none tracking-[-0.035em] tabular-nums @[1010px]:text-[48px]", cash < 0 && "text-[#ffb3a8]")} data-testid="today-cash">{money(cash)}</strong>}
          <p className="max-w-[48ch] text-[#dcc9ba]">{cash === null ? t("cash.noneText") : [on && t("cash.on", { day: dayText(on, locale) }), unknown > 0 && t("cash.unknown", { count: unknown })].filter(Boolean).join(" ")}</p>
          {data.free && (
            <Link href="/finance/funds" data-testid="today-free" className="-mx-2 flex flex-wrap items-baseline gap-x-2.5 rounded-xl px-2 py-1 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">
              <span className="text-[#dcc9ba]">{aside("panel.free")}</span>
              <strong className={cn("whitespace-nowrap text-[22px] font-bold tracking-tight tabular-nums @[1010px]:text-[25px]", data.free.left < 0 ? "text-[#ffb3a8]" : "text-[#8fe2b5]")}>{money(data.free.left)}</strong>
              <span className="text-[14.5px] text-[#dcc9ba]">{aside(data.free.left < 0 ? "panel.over" : "panel.aside", { sum: short(money(data.free.left < 0 ? -data.free.left : data.free.setAside)) })}</span>
            </Link>
          )}
          {data.others.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#dcc9ba]">{t("cash.others")}
              {data.others.map((one) => <button key={one.currency} type="button" data-testid={`today-${one.currency}`} onClick={() => onCurrency(one.currency)} className="whitespace-nowrap rounded font-semibold text-[#fff8f2] underline decoration-white/40 underline-offset-4 hover:decoration-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">{one.cash === null ? one.currency : money(one.cash, one.currency)}</button>)}
            </p>
          )}
          <Link href={canWrite ? "/finance/bank?job=bank-statement" : "/finance/bank"} className={cn(LIGHT, "mt-2 max-[480px]:w-full")} data-testid="today-upload">{canWrite ? <Upload aria-hidden /> : <Landmark aria-hidden />}{t(!canWrite ? "cash.openBank" : on ? "cash.upload" : "cash.uploadFirst")}</Link>
        </div>
        <div className="-mx-1 grid content-center gap-0.5 border-t border-white/15 pt-3.5 @[860px]:mx-0 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-5 @[860px]:pt-0">
          {row("owed", "/invoices?view=customers", owed, "+", <><i className={BAR} style={{ left: 0, width: pct(start), background: "#7fd0a4" }} /><i className={BAR} style={{ left: pct(start), width: pct(owed.total), background: OWED }} /></>)}
          {row("owe", "/finance/pay", owe, "−", <i className={BAR} style={{ left: pct(start + owed.total - owe.total), width: pct(Math.min(owe.total, top)), background: "#ffab5c" }} />)}
          <div className="mx-0 mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 border-t border-white/15 px-3 pb-1 pt-3" data-testid="today-left">
            <span><b className="block text-[15.5px] font-semibold leading-snug">{t("left")}</b><small className="block text-[13.5px] leading-snug text-[#dcc9ba]">{t(left === null ? "leftUnknown" : "leftText")}</small></span>
            <strong className={cn("whitespace-nowrap text-[21px] font-bold tracking-tight tabular-nums @[1010px]:text-[23px]", left !== null && left < 0 && "text-[#ffb3a8]")}>{left === null ? "—" : money(left)}</strong>
            {left !== null && <i aria-hidden className="relative col-span-2 h-[11px] overflow-hidden rounded-full bg-white/[0.08]"><i className={BAR} style={{ left: 0, width: pct(left), background: "#fff8f1" }} /></i>}
          </div>
        </div>
      </div>
    </section>
  )
}
