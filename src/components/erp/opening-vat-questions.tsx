"use client"

/** «Bu ƏDV ilə nə edək?» (ERP card 042a; rules O-03, I-09): the VAT the previous program left without a place — taken in the first month here, or in a declaration already. A person says it once, and it is not taken twice. */
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { useOpeningCheck, type OpeningCheckWork } from "@/components/erp/opening-check-state"
import { Back, Failed, Page, SectionHead, Waiting } from "@/components/erp/opening-parts"
import { checkPage, sectionPage } from "@/components/erp/opening-state"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { Badge, Block, BLOCK, Picture, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { capitalMonth, monthCase } from "@/lib/erp/month-cases"
import type { VatDecision, VatQuestion } from "@/lib/erp/opening-check"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import { cn } from "@/lib/utils"

const CHOICE = "flex min-h-13 w-full items-center justify-center rounded-2xl border-2 px-3.5 py-2 text-center font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

export function OpeningVatQuestionsPage() {
  const t = useTranslations("erpWork.opening.questions")
  const locale = useLocale()
  const [organization] = useLegalEntityFilter()
  const work = useOpeningCheck(organization)
  const { data, check, failed } = work
  const back = <Back href={checkPage(organization)}>{t("back")}</Back>
  if (!data || !check) return <Page>{back}{failed ? <Failed text={failed} /> : <Waiting />}</Page>
  const month = monthCase(locale, check.startsOn, "at")
  return (
    <Page>
      {back}
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        <section className={cn(BLOCK, "space-y-2")} data-testid="vat-questions">
          <SectionHead picture="vat" title={t("title")} text={t("text")} guide="openingQuestions" />
          <Failed text={failed} />
          {!check.questions.length && <p className="rounded-2xl bg-muted/60 px-4 py-3.5" data-testid="vat-none">{t("none")}</p>}
          <ul className="divide-y">{check.questions.map((one) => <Question key={one.key} work={work} check={check} one={one} month={month} maySign={data.maySign} />)}</ul>
          {check.questions.length > 0 && check.questions.every((one) => one.decision !== null) && <Button asChild className="min-h-13 w-full text-base sm:w-auto"><Link href={checkPage(organization)} data-testid="vat-done">{t("done")}</Link></Button>}
        </section>
        <Block title={t("why")} testId="vat-why">
          <ul className="divide-y">{([["vat", "take"], ["count", "filed"]] as const).map(([picture, key]) => (
            <li key={key} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"><Picture name={picture} size="sm" /><span className="min-w-0"><b className="block leading-snug">{t(key, { month, first: capitalMonth(locale, month) })}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`${key}Text`, { month })}</span></span></li>
          ))}</ul>
        </Block>
      </div>
    </Page>
  )
}

function Question({ work, check, one, month, maySign }: { work: OpeningCheckWork; check: OpeningCheck; one: VatQuestion; month: string; maySign: boolean }) {
  const t = useTranslations("erpWork.opening.questions")
  const locale = useLocale()
  const { day } = useDays()
  const paid = one.kind === "paid"
  const over = one.amount.startsWith("-")
  const choose = (decision: VatDecision) => void work.decide(one.key, one.amount, one.decision === decision ? null : decision)
  const choice = (decision: VatDecision, name: string) => (
    <button type="button" aria-pressed={one.decision === decision} onClick={() => choose(decision)} disabled={!maySign || work.busy} data-testid={`vat-${decision}-${one.key}`} className={cn(CHOICE, one.decision === decision ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:bg-muted")}>{name}</button>
  )
  return (
    <li className="grid gap-3 py-4 sm:grid-cols-[2.75rem_minmax(0,1fr)]" data-testid={`vat-question-${one.key}`}>
      {paid ? <Badge name={one.counterpartyName} round /> : <Picture name="count" size="sm" />}
      <div className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <span className="min-w-0"><b className="block break-words leading-snug">{paid ? one.counterpartyName : t("gap")}</b><span className="block text-sm text-muted-foreground">{paid ? (one.paperNumber || one.paperDate ? t(one.paperDate ? "paper" : "paperNoDay", { number: one.paperNumber || "—", day: one.paperDate ? day(one.paperDate) : "" }) : t("noPaper")) : t("gapFigures", { account: one.account, old: figure(one.old), here: figure(one.entered) })}</span></span>
          <b className="whitespace-nowrap text-2xl font-extrabold tabular-nums">{manat(one.amount.replace("-", ""))}</b>
        </div>
        <p className="leading-snug">{t(paid ? "paidText" : over ? "gapOver" : "gapText")}</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {paid ? choice("take", t("take", { month, first: capitalMonth(locale, month) })) : <Link href={sectionPage("suppliers", check.legalEntityId)} className={cn(CHOICE, "border-transparent bg-muted/60 hover:bg-muted")} data-testid={`vat-invoice-${one.key}`}>{t(over ? "fixInvoices" : "addInvoice")}</Link>}
          {choice("filed", t(paid || !over ? "filed" : "leave"))}
        </div>
        {one.decision && <p className="text-sm text-muted-foreground" data-testid={`vat-said-${one.key}`}>{t("said", { name: one.authorName, day: day(one.decidedAt) })}{maySign && <> · <button type="button" onClick={() => choose(one.decision!)} disabled={work.busy} className={cn("font-semibold hover:underline", GO)} data-testid={`vat-undo-${one.key}`}>{t("undo")}</button></>}</p>}
        {!maySign && !one.decision && <p className="text-sm font-semibold">{t("chief")}</p>}
      </div>
    </li>
  )
}
