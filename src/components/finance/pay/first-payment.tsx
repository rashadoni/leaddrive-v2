"use client"

/** A company that has not paid anything here: three ways to begin, and what the list will look like. */
import Link from "next/link"
import { rowClass } from "@/components/invoices/board/invoice-row"
import { Face, HERO, localDay, PANEL } from "@/components/invoices/board/kit"
import { defaultCurrencyCode } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { PAY_TONE, usePayWords } from "./kit"

const WAYS = [
  { id: "file", href: "/finance/pay/new?read=1", icon: "/icons/modules/davinci.svg" },
  { id: "eqaime", href: "/finance?tab=e-qaime", icon: "/icons/documents/pdf.svg" },
  { id: "hand", href: "/finance/pay/new", icon: "/icons/accounting/pay.svg" },
] as const
const SAMPLE = [{ id: "late", tone: "bad", sum: 1416 }, { id: "rent", tone: "good", sum: 2400 }, { id: "net", tone: "good", sum: 177 }] as const

export function FirstPayment({ canWrite }: { canWrite: boolean }) {
  const { t, money, day } = usePayWords()
  return (
    <>
      <section className={HERO} data-testid="first-payment">
        <div className="grid gap-2 p-5 @[760px]:px-8 @[760px]:pb-5 @[760px]:pt-8"><h2 className="text-balance text-[28px] font-bold leading-[1.14] tracking-tight">{t("first.title")}</h2><p className="max-w-[60ch] text-[#dcc9ba]">{t("first.text")}</p></div>
        {canWrite ? (
          <div className="grid gap-3 px-4 pb-5 @[760px]:grid-cols-3 @[760px]:px-8 @[760px]:pb-8">
            {WAYS.map((way) => (
              <Link key={way.id} href={way.href} data-testid={`first-${way.id}`} className="grid content-start gap-1.5 rounded-[18px] border border-white/25 bg-white/[0.08] px-[18px] py-4 transition-colors hover:border-white/50 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={way.icon} alt="" className="h-11 w-11" /><b className="text-[17px] font-semibold leading-snug">{t(`first.${way.id}`)}</b><span className="text-[14px] leading-relaxed text-[#dcc9ba]">{t(`first.${way.id}Text`)}</span>
              </Link>
            ))}
          </div>
        ) : <p className="px-5 pb-6 font-medium @[760px]:px-8">{t("first.readOnly")}</p>}
      </section>
      <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} aria-label={t("first.sample")}>
        <div className="flex flex-wrap items-baseline gap-x-3 px-2 pb-1.5 pt-4 @[760px]:px-3.5"><h2 className="text-[17px] font-bold tracking-tight">{t("first.sample")}</h2><span className="text-[14.5px] text-muted-foreground">{t("first.sampleText")}</span></div>
        {SAMPLE.map((row, index) => (
          <div key={row.id} className={cn(rowClass(index === 0), "opacity-60")}>
            <Face name={t(`first.${row.id}Name`)} />
            <div className="min-w-[33%] flex-1 basis-0"><b className="block truncate text-[15.5px] font-semibold">{t(`first.${row.id}Name`)}</b><span className="block truncate text-[13.5px] text-muted-foreground">{t(`first.${row.id}What`)}</span></div>
            <b className={cn("order-2 flex flex-[1_1_calc(100%-176px)] items-center gap-2 text-[14.5px] font-semibold @[760px]:order-none", PAY_TONE[row.tone])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{row.id === "late" ? t("state.late", { days: 3 }) : row.id === "rent" ? t("state.until", { day: day(localDay(4)) }) : t("state.left", { days: 2 })}</b>
            <b className="order-1 whitespace-nowrap text-right text-[16.5px] font-bold tabular-nums tracking-tight @[760px]:order-none">{money(row.sum, defaultCurrencyCode())}</b>
          </div>
        ))}
      </section>
    </>
  )
}
