"use client"

/** A company with no money written down yet: three ways to begin, and what the panel will look like. */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { HERO, PANEL } from "@/components/invoices/board/kit"
import { cn } from "@/lib/utils"

const WAYS = [
  { id: "bank", href: "/finance/bank?job=bank-statement", icon: "/icons/accounting/bank.svg" },
  { id: "invoice", href: "/invoices/create", icon: "/icons/accounting/in.svg" },
  { id: "bill", href: "/finance/pay/new", icon: "/icons/accounting/pay.svg" },
] as const
const SAMPLE = [38, 46, 30, 58, 49, 66, 52, 71, 60, 78, 69, 84]

export function FirstMoney({ canWrite }: { canWrite: boolean }) {
  const t = useTranslations("finance.panel.first")
  return (
    <>
      <section className={HERO} data-testid="first-money" data-tour-id="finance-figures">
        <div className="grid gap-2 p-5 @[760px]:px-8 @[760px]:pb-5 @[760px]:pt-8"><h2 className="text-balance text-[28px] font-bold leading-[1.14] tracking-tight">{t("title")}</h2><p className="max-w-[60ch] text-[#dcc9ba]">{t(canWrite ? "text" : "readOnly")}</p></div>
        {canWrite && (
          <div className="grid gap-3 px-4 pb-5 @[760px]:grid-cols-3 @[760px]:px-8 @[760px]:pb-8">
            {WAYS.map((way) => (
              <Link key={way.id} href={way.href} data-testid={`first-${way.id}`} className="grid content-start gap-1.5 rounded-[18px] border border-white/25 bg-white/[0.08] px-[18px] py-4 transition-colors hover:border-white/50 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={way.icon} alt="" className="h-11 w-11 rounded-xl bg-[#fff8f1] p-1" /><b className="text-[17px] font-semibold leading-snug">{t(way.id)}</b><span className="text-[14px] leading-relaxed text-[#dcc9ba]">{t(`${way.id}Text`)}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
      <section className={cn(PANEL, "grid gap-3 p-5")} aria-label={t("later")}>
        <p className="flex flex-wrap items-baseline gap-x-3"><b className="text-[17px] font-bold tracking-tight">{t("later")}</b><span className="text-[14.5px] text-muted-foreground">{t("sample")}</span></p>
        <div aria-hidden className="grid grid-cols-12 gap-1 opacity-60">
          {SAMPLE.map((height, index) => <span key={index} className="flex h-[110px] items-end justify-center gap-0.5"><i className="w-[19px] min-w-0 shrink rounded-t-[5px] bg-[#2f9d63] dark:bg-[#57bf8a]" style={{ height: `${height}%` }} /><i className="w-[19px] min-w-0 shrink rounded-t-[5px] bg-[#f58a3c] dark:bg-[#f29a58]" style={{ height: `${height * 0.72}%` }} /></span>)}
        </div>
      </section>
    </>
  )
}
