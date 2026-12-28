"use client"

/**
 * A vacancy as a candidate reads it: on their own page (`/is/<token>`) and beside the questions it is written with, so HR see
 * the very same card. The words of the program — «Təcrübəsi olsun» — are in the reader's language, the company's own as written.
 */
import { useLocale, useTranslations } from "next-intl"
import { HiringPicture, payRange } from "@/components/mtm/hiring-parts"
import { readyWant, vacancyPicture } from "@/lib/mtm/hiring"
import type { VacancyAdvert } from "@/lib/mtm/hiring-store"

export function VacancyAdvertCard({ advert, payUnsaid }: { advert: VacancyAdvert; /** The question about the pay has not been answered yet. */ payUnsaid?: boolean }) {
  const t = useTranslations("vacancyPage"), locale = useLocale()
  return <article className="grid gap-3 rounded-[1.25rem] bg-card p-4 text-card-foreground shadow-sm sm:p-5" data-testid="vacancy-advert">
    <p className="break-words text-sm text-muted-foreground">{[advert.company, advert.place].filter(Boolean).join(", ")}</p>
    <HiringPicture name={vacancyPicture(advert.title)} className="h-14 w-14" />
    <h2 className="break-words text-2xl font-extrabold leading-tight tracking-tight" data-testid="vacancy-advert-title">{advert.title}</h2>
    {payUnsaid ? null : <p className="font-bold" data-testid="vacancy-advert-pay">{advert.pay ? payRange(advert.pay, locale, t) : t("payByAgreement")}</p>}
    {advert.wants.length ? <ul className="m-0 grid list-none gap-1.5 p-0">{advert.wants.map((want) => { const ready = readyWant(want); return <li key={want} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2 leading-snug before:mt-[0.45rem] before:h-2 before:w-2 before:rounded-full before:bg-orange-600 before:content-['']"><span className="break-words">{ready ? t(`wants.${ready}`) : want}</span></li> })}</ul> : null}
    {advert.about ? <p className="whitespace-pre-line break-words text-[15px] leading-relaxed">{advert.about}</p> : null}
  </article>
}
