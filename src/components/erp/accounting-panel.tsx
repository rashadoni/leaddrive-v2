"use client"

/**
 * The panel of «Бухгалтерия» (the owner's mock-up docs/mockups/erp-ux): the e-qaimə that wait for a number, the month so
 * far, and the rules of the books as tiles that say how each is set. What is not in the first version is not promised.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, TriangleAlert } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { NEW_SERVICE } from "@/components/erp/service-steps"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Block, BLOCK, Picture, Tag, Tile } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import type { AccountingSummary } from "@/lib/erp/directory-cards"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { useMonthInside, useMonthName } from "@/components/erp/month-field"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

const RULES = ["organization", "cost", "vat", "chart", "opening"] as const
type Rule = (typeof RULES)[number]
const RULE_PAGE: Record<Rule, string> = {
  organization: "/accounting/settings/organizations", cost: "/accounting/cost", vat: "/accounting/settings/taxes", chart: "/accounting/settings/chart", opening: "/warehouse/opening-stock",
}
const RULE_PICTURE: Record<Rule, string> = { organization: "organization", cost: "cost", vat: "vat", chart: "chart", opening: "opening" }

export function AccountingPanel({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.accounting")
  const problemText = useErpProblem()
  const [data, setData] = useState<AccountingSummary | null>(null)
  const [failed, setFailed] = useState("")
  const [organization] = useLegalEntityFilter()
  const guide = useScreenGuide("books")
  const query = organization ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(organization)}` : ""
  useEffect(() => {
    let live = true
    erpRequest<{ summary: AccountingSummary }>(`/summary${query}`).then(({ summary }) => { if (live) { setData(summary); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText, query])
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="accounting-panel">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="accounting" from="modules" size="lg" />
        <div className="min-w-0 flex-1 basis-56"><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("hint")}</p><GuideButton guide={guide} /></div>
        {filter}
        <Button asChild variant="outline" className="min-h-11"><Link href="/accounting/settings">{t("settings")}</Link></Button>
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="panel-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : (
        <>
          <div className="grid gap-4 @[56rem]:grid-cols-2"><Eqaime data={data} href={`/accounting/eqaime${query}`} /><Month data={data} /></div>
          <Cancelled data={data} />
          <VatOfMonth data={data} />
          <Money data={data} query={query} />
          <Debts data={data} query={query} />
          <Reports query={query} />
          <Rules data={data} />
        </>
      )}
    </div>
  )
}

/** How many wait for a number and how many of them are late (rule E-04). */
function Eqaime({ data, href }: { data: AccountingSummary; href: string }) {
  const t = useTranslations("erpWork.accounting.eqaime")
  const { missing, late, withNumber } = data.eqaime
  const onTime = missing - late
  const parts = [["with", withNumber, "bg-emerald-600"], ["today", onTime, "bg-foreground/25"], ["late", late, "bg-primary"]] as const
  const total = withNumber + missing
  return (
    <section className={cn(BLOCK, "flex flex-col gap-4")} data-testid="panel-eqaime">
      <div className="flex items-center gap-3.5">
        <Picture name="eqaime" />
        <div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight sm:text-2xl">{late ? <Link href={href} className="hover:underline" data-testid="panel-late-eqaime">{t("lateCount", { count: late })}</Link> : t(missing ? "waits" : "fine", { count: missing })}</h2><p className="text-sm text-muted-foreground">{t(late ? "lateText" : missing ? "waitsText" : "fineText")}</p></div>
      </div>
      <div className="space-y-3">
        <span className="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>{total > 0 && parts.map(([key, count, colour]) => (count > 0 ? <span key={key} className={cn("block h-full", colour)} style={{ width: `${(count / total) * 100}%` }} /> : null))}</span>
        <ul className="grid grid-cols-3 gap-2">{parts.map(([key, count, colour]) => <li key={key} className="flex flex-col-reverse justify-end rounded-2xl bg-muted/60 p-3"><span className="text-sm leading-snug text-muted-foreground"><span className={cn("mr-1.5 inline-block size-2.5 rounded-[3px]", colour)} aria-hidden />{t(`parts.${key}`)} </span><b className="text-xl font-extrabold tabular-nums">{count}</b></li>)}</ul>
      </div>
      <Button asChild variant={missing ? "default" : "outline"} className="mt-auto min-h-12 w-fit px-6 text-base font-semibold"><Link href={href} data-testid="panel-write-numbers">{t(missing ? "write" : "open")}</Link></Button>
    </section>
  )
}

function Month({ data }: { data: AccountingSummary }) {
  const t = useTranslations("erpWork.accounting.month")
  const monthName = useMonthName()
  const row = (key: "bought" | "sold" | "vat", picture: string, amount: string) => (
    <li className="flex items-center gap-3.5 rounded-2xl bg-muted/60 p-3" data-testid={`month-${key}`}><Picture name={picture} size="sm" /><span className="min-w-0 flex-1 font-semibold leading-snug">{t(key)}{key === "vat" && <span className="block text-sm font-normal text-muted-foreground">{t("vatText")}</span>}</span><b className="whitespace-nowrap text-lg tabular-nums">{formatFigure(amount, SCALE.money)} ₼</b></li>
  )
  return (
    <Block title={monthName(data.today.slice(0, 7))} side={<Tag>{t("documents", { count: data.month.documents })}</Tag>} testId="panel-month">
      <ul className="grid gap-2">{row("bought", "receive", data.month.bought)}{row("sold", "sale", data.month.sold)}{row("vat", "vat", data.month.vat)}</ul>
    </Block>
  )
}

/** «НДС за месяц» (card 039): the month that waits for its offset, or the last one that is over. */
function VatOfMonth({ data }: { data: AccountingSummary }) {
  const t = useTranslations("erpWork.accounting.month")
  const monthWord = useMonthWords(data.today)
  if (!data.vatMonth) return null
  const { month, waits, legalEntityId } = data.vatMonth
  return (
    <section className={cn(BLOCK, "flex flex-wrap items-center gap-4", waits && "border-primary/40")} data-testid="panel-vat" data-waits={waits}>
      <Picture name="tax" from="accounting" />
      <div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold leading-tight">{t("vatMonth", { month: monthWord(month, "of", true), plain: monthWord(month, "of") })}</h2><p className="text-muted-foreground">{t(waits ? "vatWaits" : "vatReady")}</p></div>
      <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><Link href={`/accounting/vat?month=${month}&organization=${encodeURIComponent(legalEntityId)}`} data-testid="panel-vat-open">{t(waits ? "vatCheck" : "vatOpen")}</Link></Button>
    </section>
  )
}

/** What we owe, and whether every document found its accounts (card 024). */
/** The supplier took the invoice back after the goods had come: what to ask of whom (rule E-12v). */
function Cancelled({ data }: { data: AccountingSummary }) {
  const t = useTranslations("erpWork.incoming")
  if (!data.cancelled?.count) return null
  return (
    <section className={cn(BLOCK, "flex flex-wrap items-center gap-4 border-destructive/30")} role="alert" data-testid="panel-cancelled">
      <Picture name="negative" />
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-lg font-bold leading-tight">{t("cancelledTitle", { count: data.cancelled.count })}</h2>
        <p className="text-muted-foreground">{t("cancelledText")}</p>
        <ul className="mt-1.5 space-y-0.5">{data.cancelled.first.map((one) => <li key={one.documentId}><Link href={`${DOCUMENT_PAGES.receipt}/${one.documentId}`} className="inline-flex min-h-6 flex-wrap items-center gap-x-2 font-semibold text-orange-800 hover:underline dark:text-orange-300">{one.supplier} · {one.serial}</Link></li>)}</ul>
      </div>
      <Button asChild variant="outline" className="min-h-11"><Link href="/warehouse/eqaime">{t("list")}</Link></Button>
    </section>
  )
}

/** The questions asked most (ERP card 028), and the way to all of them. */
const REPORTS = [["balance", "cost"], ["card", "eqaime"], ["subkonto", "party"]] as const
function Reports({ query }: { query: string }) {
  const t = useTranslations("erpWork.ledger")
  const panel = useTranslations("erpWork.accounting.reports")
  return (
    <Block title={t("back")} testId="panel-reports" className="@container">
      <div className="grid gap-2.5 @[34rem]:grid-cols-2 @[70rem]:grid-cols-4">
        {REPORTS.map(([one, picture]) => <Tile key={one} picture={picture} name={t(`asks.${one}.name`)} text={panel(one)} href={`/accounting/reports/${one}${query}`} testId={`panel-report-${one}`} />)}
        <Tile picture="turnover" name={panel("all")} text={panel("allText")} href="/accounting/reports" testId="panel-report-all" />
      </div>
    </Block>
  )
}

/** «Pulumuz»: how much there is, and the two things one does with it every day. */
function Money({ data, query }: { data: AccountingSummary; query: string }) {
  const t = useTranslations("erpWork.accounting.money")
  const sum = (amount: string) => `${formatFigure(amount, SCALE.money)} ₼`
  return (
    <Block title={t("title")} testId="panel-money" className="@container">
      <div className="grid gap-2.5 @[36rem]:grid-cols-2 @[64rem]:grid-cols-4">
        <Tile picture="bank" from="accounting" name={sum(data.money.bank)} text={t("bank")} href={`/accounting/bank${query}`} testId="panel-bank" />
        <Tile picture="cash" from="accounting" name={sum(data.money.cash)} text={t("cash")} href={`/accounting/cash${query}`} testId="panel-cash" />
        <Tile picture="in" from="accounting" name={t("came")} text={t("cameText")} href="/accounting/bank/in/new" testId="panel-came" />
        <Tile picture="pay" from="accounting" name={t("paid")} text={t("paidText")} href="/accounting/bank/out/new" testId="panel-paid" />
      </div>
    </Block>
  )
}

function Debts({ data, query }: { data: AccountingSummary; query: string }) {
  const t = useTranslations("erpWork.accounting.debts")
  const modules = useOrgModules()
  if (!data.debt) return null
  return (
    <Block title={t("title")} testId="panel-debts" className="@container">
      <div className="grid gap-2.5 @[56rem]:grid-cols-3">
        <Tile picture="contracts" from="modules" name={t("owe")} text={data.debt.invoices ? t("oweText", { sum: `${formatFigure(data.debt.total, SCALE.money)} ₼`, count: data.debt.invoices }) : t("oweNone")} href={`/accounting/contracts${query}`} testId="panel-owe" />
        <Tile picture={data.waiting ? "negative" : "chart"} name={t("missing")} text={data.waiting ? t("missingText", { count: data.waiting }) : t("missingNone")} href="/accounting/not-reflected" testId="panel-missing" />
        <Tile picture="manual" name={t("byHand")} text={t("byHandText")} href={`/accounting/operations${query}`} testId="panel-by-hand" />
        {modules.has("warehouse") && <Tile picture="fee" from="accounting" name={t("service")} text={t("serviceText")} href={NEW_SERVICE} testId="panel-service" />}
        <Tile picture="swap" from="accounting" name={t("adjust")} text={t("adjustText")} href="/accounting/adjustments" testId="panel-adjust" />
        <Tile picture="documents/signed" name={t("act")} text={t("actText")} href="/accounting/reconciliations" testId="panel-act" />
      </div>
    </Block>
  )
}

/** «Uçotun qaydaları»: how each rule is said now; a press tells what it means and leads to its form. */
function Rules({ data }: { data: AccountingSummary }) {
  const t = useTranslations("erpWork.accounting.rules")
  const modules = useOrgModules()
  const [open, setOpen] = useState<Rule | null>(null)
  const monthInside = useMonthInside()
  const { organization, valuation, vatPayer, accounts, opening, costFrom } = data.rules
  const said: Record<Rule, { ready: boolean; text: string }> = {
    organization: { ready: organization.ready, text: organization.count > 1 ? t("organization.several", { count: organization.count }) : organization.name ? (organization.ready ? organization.name : t("organization.noVoen", { name: organization.name })) : t("organization.none") },
    // The way it is counted is one; what waits is the day it is counted from (rule B-112).
    cost: { ready: Boolean(costFrom), text: costFrom ? t("cost.from", { month: monthInside(costFrom.slice(0, 7)) }) : t("cost.waits") },
    vat: { ready: true, text: t(vatPayer ? "vat.payer" : "vat.exempt") },
    chart: { ready: true, text: accounts ? t("chart.accounts", { count: accounts }) : t("chart.supplied") },
    opening: { ready: opening, text: t(opening ? "opening.done" : "opening.waits") },
  }
  const ready = RULES.filter((one) => said[one].ready).length
  /** The opening stock lives in «Склад»: who does not have it is not led there. */
  const reachable = (rule: Rule) => rule !== "opening" || modules.has("warehouse")
  return (
    <Block title={t("title")} side={<Tag tone={ready === RULES.length ? "good" : "hot"} testId="rules-ready">{t("ready", { count: ready, all: RULES.length })}</Tag>} testId="panel-rules" className="@container">
      <div className="grid grid-cols-2 gap-2.5 @[56rem]:grid-cols-5">
        {RULES.map((one) => (
          <button key={one} type="button" aria-expanded={open === one} onClick={() => setOpen((before) => (before === one ? null : one))} data-testid={`rule-${one}`}
            className={cn("relative flex flex-col items-start gap-2.5 rounded-2xl border-2 border-transparent bg-muted/60 p-3.5 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @max-[56rem]:last:col-span-2", open === one && "border-primary bg-card hover:border-primary")}>
            <Picture name={RULE_PICTURE[one]} />
            <span className={cn("absolute right-3 top-3 grid size-7 place-items-center rounded-full", said[one].ready ? "bg-emerald-600/12 text-emerald-700 dark:text-emerald-300" : "bg-primary/12 text-orange-800 dark:text-orange-300")}>{said[one].ready ? <Check className="size-4" aria-label={t("isReady")} /> : <TriangleAlert className="size-4" aria-label={t("notReady")} />}</span>
            <span className="min-w-0"><span className="block font-bold leading-snug">{t(`${one}.name`)}</span><span className="mt-0.5 block break-words text-sm leading-snug text-muted-foreground">{said[one].text}</span></span>
          </button>
        ))}
      </div>
      {open && (
        <div className="mt-3 rounded-2xl bg-muted/60 p-4 md:p-5" data-testid="rule-open">
          <h3 className="text-xl font-extrabold leading-snug">{t(`${open}.question`)}</h3>
          <p className="mt-1 max-w-3xl text-muted-foreground">{t(`${open}.text`)}</p>
          {open === "cost" && <Cost chosen={valuation} />}
          {reachable(open) && <Button asChild variant="outline" className="mt-4 min-h-11 bg-card"><Link href={RULE_PAGE[open]} data-testid="rule-form">{t(open === "cost" && !costFrom ? "cost.begin" : `${open}.form`)}</Link></Button>}
        </div>
      )}
    </Block>
  )
}

/** Bought at 12, 14 and 16: what the first sold one cost, by either rule. */
function Cost({ chosen }: { chosen: "average" | "fifo" }) {
  const t = useTranslations("erpWork.accounting.rules.cost")
  const card = (rule: "average" | "fifo", bars: readonly number[], first: boolean) => (
    <div className={cn("rounded-2xl border-2 bg-card p-4", chosen === rule ? "border-primary" : "border-transparent opacity-75")} data-testid={`cost-${rule}`}>
      <p className="mb-3 flex flex-wrap items-center gap-2 font-bold">{t(rule)}{chosen === rule ? <Tag tone="hot">{t("ours")}</Tag> : <Tag>{t("later")}</Tag>}</p>
      <div className="flex h-16 items-end gap-1.5" aria-hidden>{bars.map((bar, index) => <span key={index} className={cn("grid flex-1 place-items-end justify-center rounded-lg pb-1 text-sm font-bold tabular-nums", first && index === 0 ? "bg-primary text-primary-foreground" : "bg-primary/35")} style={{ height: `${(bar / 16) * 100}%` }}>{bar}</span>)}</div>
      <p className="mt-2.5 text-sm text-muted-foreground">{t(`${rule}Text`)}</p>
    </div>
  )
  return <div className="mt-4 grid gap-3 @[40rem]:grid-cols-2">{card("average", [14, 14, 14], false)}{card("fifo", [12, 14, 16], true)}</div>
}
