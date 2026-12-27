"use client"

/**
 * «Başlanğıc qalıqlar» (ERP card 042; rules A-77, A-77a, A-78, A-86; the owner's pictures docs/mockups/erp-opening-balances): the day the books begin,
 * the six things that are brought over with what each has, and whether what there is covers what is owed. «Cədvəl» is the program's assistant.
 */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { OpeningAssistant } from "@/components/erp/opening-assistant"
import { Back, BeginSteps, Failed, Page, SectionHead, useWholeDay, Waiting } from "@/components/erp/opening-parts"
import { homePage, sectionPage, useOpeningHome, type OpeningHomeWork } from "@/components/erp/opening-state"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { MonthField } from "@/components/erp/month-field"
import { GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { Block, BLOCK, LookSwitch, Picture, Tag, useDays, useLook, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { monthCase } from "@/lib/erp/month-cases"
import { dayAfter, dayBefore, offeredStarts, totalOf, type OpeningSection } from "@/lib/erp/opening-balances"
import type { OpeningHome, SectionGlance } from "@/lib/erp/opening-balances-store"
import { cn } from "@/lib/utils"

export function OpeningPage() {
  const t = useTranslations("erpWork.opening")
  const [organization, choose] = useLegalEntityFilter()
  const [look, setLook] = useLook()
  const work = useOpeningHome(organization)
  const [changing, setChanging] = useState(false)
  const { data, failed } = work
  const back = <Back href="/accounting">{t("backToBooks")}</Back>
  if (!data || !look) return <Page>{back}{failed ? <Failed text={failed} /> : <Waiting />}</Page>
  const { home } = data
  if (!home) return <Page>{back}<section className={BLOCK}><p data-testid="opening-no-organization">{t("noOrganization")} <Link href="/accounting/settings/organizations" className={cn("font-semibold hover:underline", GO)}>{t("addOrganization")}</Link></p></section></Page>
  const organizations = data.entities.length > 1 && (
    <select value={home.legalEntityId} onChange={(event) => { setChanging(false); choose(event.target.value) }} aria-label={t("organization")} className="h-11 max-w-full rounded-xl border border-input bg-card px-3 font-semibold" data-testid="opening-organization">
      {data.entities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
    </select>
  )
  if (!home.openingOn || changing) return <Page>{changing ? <Back href={homePage(home.legalEntityId)}>{t("title")}</Back> : back}{organizations}<DayChoice work={work} home={home} mayWrite={data.mayWrite} onStop={changing ? () => setChanging(false) : null} onDone={() => setChanging(false)} /></Page>
  const looks = <LookSwitch look={look} onChange={setLook} />
  const live = data.trial?.state === "live", signed = data.trial?.signed === true
  if (look === "sheet") return <Page>{back}<OpeningAssistant home={home} live={live} signed={signed} organizations={organizations} looks={looks} mayWrite={data.mayWrite} onDay={() => setChanging(true)} /></Page>
  return (
    <Page>
      {back}
      <Failed text={failed} />
      <Head home={home} live={live} signed={signed} looks={looks} organizations={organizations} mayWrite={data.mayWrite} onDay={() => setChanging(true)} />
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        <Tiles home={home} mayWrite={data.mayWrite} />
        <div className="grid gap-4"><Balance home={home} /><FromExcel home={home} /></div>
      </div>
    </Page>
  )
}

function Head({ home, live, signed, looks, organizations, mayWrite, onDay }: { home: OpeningHome; /** The work has begun: the way to it is not drawn. */ live: boolean; signed: boolean; looks: React.ReactNode; organizations: React.ReactNode; mayWrite: boolean; onDay: () => void }) {
  const t = useTranslations("erpWork.opening")
  const wholeDay = useWholeDay()
  return (
    <section className={cn(BLOCK, "space-y-4")}>
      <SectionHead picture="opening" title={t("title")} looks={<>{organizations}{looks}</>} guide="opening"
        text={<>{home.legalEntityName} · <span data-testid="opening-day">{wholeDay(home.openingOn!)}</span>{mayWrite && <> · <button type="button" onClick={onDay} className={cn("font-semibold hover:underline", GO)} data-testid="opening-change-day">{t("changeDay")}</button></>}</>} />
      {!live && <BeginSteps at="enter" organization={home.legalEntityId} finished={signed ? ["check"] : []} />}
    </section>
  )
}

// The day

function DayChoice({ work, home, mayWrite, onStop, onDone }: { work: OpeningHomeWork; home: OpeningHome; mayWrite: boolean; onStop: (() => void) | null; onDone: () => void }) {
  const t = useTranslations("erpWork.opening")
  const { day } = useDays()
  const locale = useLocale()
  const offered = offeredStarts(home.today)
  const stands = home.openingOn ? dayAfter(home.openingOn) : home.goodsOn && /-01$/.test(dayAfter(home.goodsOn)) ? dayAfter(home.goodsOn) : offered[offered.length - 1].endsWith("01-01") ? offered[offered.length - 1] : offered.find((one) => one.endsWith("-01-01")) ?? offered[0]
  const [start, setStart] = useState(stands)
  const [other, setOther] = useState(!offered.includes(stands))
  const tile = (on: boolean, press: () => void, name: string, text: string, testId: string) => (
    <button key={testId} type="button" aria-pressed={on} onClick={press} data-testid={testId} className={cn("grid gap-0.5 rounded-2xl border-2 px-4 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-border hover:bg-card")}><b className="text-lg leading-tight">{name}</b><span className="text-sm text-muted-foreground">{text}</span></button>
  )
  const plate = (picture: string, name: string, text: string, testId: string) => <div className="flex items-center gap-3.5 rounded-2xl bg-muted/60 p-3.5" data-testid={testId}><Picture name={picture} size="sm" /><span className="min-w-0"><b className="block leading-snug">{name}</b><span className="block text-sm leading-snug text-muted-foreground">{text}</span></span></div>
  const whole = useWholeDay()
  return (
    <>
      <section className={cn(BLOCK, "space-y-5")} data-testid="opening-day-choice">
        <SectionHead picture="opening" title={t("day.title")} text={t("day.text")} guide="opening" />
        <Failed text={work.failed} />
        <div className="grid grid-cols-2 gap-2.5 @[46rem]:grid-cols-4">
          {offered.map((one) => tile(!other && start === one, () => { setOther(false); setStart(one) }, day(one), one.slice(0, 4), `start-${one}`))}
          {tile(other, () => setOther(true), t("day.other"), t("day.otherText"), "start-other")}
        </div>
        {other && <MonthField value={start.slice(0, 7)} onChange={(month) => setStart(`${month}-01`)} label={t("day.other")} testId="start-month" />}
        <div className="grid items-center gap-3 @[46rem]:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)]">
          {plate("opening", t("day.balancesOn"), t("day.balancesText", { day: whole(dayBefore(start)) }), "plate-balances")}
          <span className={cn("justify-self-center text-2xl font-extrabold @max-[46rem]:rotate-90", GO)} aria-hidden>→</span>
          {plate("receive", t("day.workFrom"), t("day.workText", { day: whole(start) }), "plate-work")}
        </div>
        <p className="text-sm leading-snug text-muted-foreground">{t("day.why")}</p>
        {mayWrite ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button className="min-h-13 px-7 text-base max-sm:w-full" disabled={work.busy || dayBefore(start) === home.openingOn} onClick={() => void work.setDay(dayBefore(start)).then((done) => { if (done) onDone() })} data-testid="opening-set-day">{work.busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t(home.openingOn ? "day.move" : "day.begin", { month: monthCase(locale, start.slice(0, 7), "from") })}</Button>
            {onStop && <Button variant="ghost" className="min-h-12 max-sm:w-full" onClick={onStop} disabled={work.busy} data-testid="opening-keep-day">{t("day.keep")}</Button>}
          </div>
        ) : <p className="font-semibold">{t("readOnly")}</p>}
      </section>
      {!home.openingOn && (
        <Block title={t("prepare.title")} side={<span className="text-sm text-muted-foreground">{t("prepare.text")}</span>} testId="opening-prepare">
          <div className="grid gap-3 @[34rem]:grid-cols-2 @[70rem]:grid-cols-4">
            {plate("stock", t("prepare.goods"), t("prepare.goodsText"), "prepare-goods")}{plate("party", t("prepare.debts"), t("prepare.debtsText"), "prepare-debts")}
            {plate("accounting/bank", t("prepare.money"), t("prepare.moneyText"), "prepare-money")}{plate("vat", t("prepare.vat"), t("prepare.vatText"), "prepare-vat")}
          </div>
        </Block>
      )}
    </>
  )
}

// The six things

type Thing = "goods" | "money" | "customers" | "suppliers" | "vat" | "budget"
interface Told { id: Thing; picture: string; from?: PictureFolder; text: string; sum: string; state: "posted" | "draft" | null; href: string }
function useThings(home: OpeningHome): Told[] {
  const t = useTranslations("erpWork.opening.things")
  const of = (section: OpeningSection): SectionGlance | undefined => home.sections.find((one) => one.section === section && one.lines > 0)
  const stateOf = (...some: (SectionGlance | undefined)[]): Told["state"] => { const there = some.filter((one): one is SectionGlance => Boolean(one)); return there.length ? (there.every((one) => one.state === "posted") ? "posted" : "draft") : null }
  const [money, customers, suppliers, input, advances, budget] = [of("money"), of("customers"), of("suppliers"), of("vat"), of("advances_vat"), of("budget")]
  const page = (section: OpeningSection) => sectionPage(section, home.legalEntityId)
  const { goods } = home
  const counted = (one: SectionGlance | undefined, none: string, key: "ours" | "theirs") => (one ? [one.debts ? t("invoices", { count: one.debts }) : "", one.advances ? t(`advances.${key}`, { count: one.advances }) : ""].filter(Boolean).join(", ") : none)
  const goodsState = goods.documents.length && goods.items ? (goods.documents.every((one) => one.state === "posted") ? "posted" : "draft") : null
  return [
    { id: "goods", picture: "stock", text: goods.items ? t("goodsText", { items: goods.items, places: goods.warehouses }) : t("goodsNone"), sum: goods.total, state: goodsState, href: goods.documents.length === 1 ? `${DOCUMENT_PAGES.opening}/${goods.documents[0].id}` : goods.documents.length ? DOCUMENT_PAGES.opening : `${DOCUMENT_PAGES.opening}/new` },
    { id: "money", picture: "bank", from: "accounting", text: money ? t("places", { count: money.lines }) : t("moneyNone"), sum: money?.total ?? "0.00", state: stateOf(money), href: page("money") },
    { id: "customers", picture: "sale", text: counted(customers, t("customersNone"), "theirs"), sum: customers?.debtTotal ?? "0.00", state: stateOf(customers), href: page("customers") },
    { id: "suppliers", picture: "party", text: counted(suppliers, t("suppliersNone"), "ours"), sum: suppliers?.debtTotal ?? "0.00", state: stateOf(suppliers), href: page("suppliers") },
    { id: "vat", picture: "vat", text: [input ? t("invoices", { count: input.lines }) : "", advances ? t("advances.plain", { count: advances.lines }) : ""].filter(Boolean).join(", ") || t("vatNone"), sum: totalOf([input?.total ?? "0", advances?.total ?? "0"]), state: stateOf(input, advances), href: page("vat") },
    { id: "budget", picture: "tax", from: "accounting", text: t("budgetText"), sum: budget?.total ?? "0.00", state: stateOf(budget), href: page("budget") },
  ]
}

function Tiles({ home, mayWrite }: { home: OpeningHome; mayWrite: boolean }) {
  const t = useTranslations("erpWork.opening")
  const modules = useOrgModules()
  // The goods open in «Склад»; whoever has only the books sees how much of them there is.
  const things = useThings(home)
  // The VAT is written with the debts: nothing is entered on a page of its own.
  const first = things.find((one) => one.state === null && one.id !== "vat" && (one.id !== "goods" || modules.has("warehouse")))?.id
  return (
    <div className="grid gap-3 @[44rem]:grid-cols-2" data-testid="opening-tiles">{things.map((one) => {
      const now = mayWrite && one.id === first
      const opens = one.id !== "goods" || modules.has("warehouse")
      return (
        <section key={one.id} className={cn("flex min-h-40 flex-col justify-between gap-3 rounded-2xl border-2 p-4 shadow-xs", now ? "border-primary bg-primary/8" : "border-transparent bg-card")} data-testid={`thing-${one.id}`}>
          <div className="flex items-center gap-3.5">
            <Picture name={one.picture} from={one.from} />
            <span className="min-w-0 flex-1"><b className="block break-words text-[1.05rem] leading-snug">{t(`things.${one.id}`)}</b><span className="block text-sm leading-snug text-muted-foreground">{one.text}</span></span>
            <span className="shrink-0"><Tag tone={one.state === "posted" ? "good" : one.state === "draft" ? "plain" : now ? "hot" : "plain"} testId={`state-${one.id}`}>{t(one.state === "posted" ? "entered" : one.state === "draft" ? "drafted" : "notEntered")}</Tag></span>
          </div>
          <div className="flex flex-wrap items-end justify-between gap-2.5 border-t pt-3">
            <b className="whitespace-nowrap text-2xl font-extrabold tabular-nums" data-testid={`sum-${one.id}`}>{isSum(one.sum) ? manat(one.sum) : "—"}</b>
            {opens && <Button asChild variant={now ? "default" : "outline"} className="min-h-11 px-5"><Link href={one.href} data-testid={`open-${one.id}`}>{t(one.state === null && mayWrite && one.id !== "vat" ? "enter" : "open")}</Link></Button>}
          </div>
          {one.id === "goods" && home.goods.uncosted && <p className="rounded-xl bg-primary/10 px-3 py-2 text-sm leading-snug" data-testid="goods-uncosted">{t("uncosted")} <Link href="/accounting/cost" className={cn("font-semibold hover:underline", GO)}>{t("uncostedLink")}</Link></p>}
          {one.id === "customers" && home.paymentsWait > 0 && <p className="rounded-xl bg-primary/10 px-3 py-2 text-sm leading-snug" data-testid="payments-wait">{t("paymentsWait", { count: home.paymentsWait })}</p>}
        </section>
      )
    })}</div>
  )
}

/** «Есть» and «Должны» (rule A-78): the two totals of the assistant, and the difference that stops nothing. */
function Balance({ home }: { home: OpeningHome }) {
  const t = useTranslations("erpWork.opening.balance")
  const { debit, credit, difference } = home.totals
  const [has, owes] = [Number(debit), Number(credit)]
  const most = Math.max(has, owes, 1)
  const bar = (id: string, name: string, sum: string, part: number, colour: string) => (
    <div data-testid={`balance-${id}`}><p className="flex flex-wrap items-baseline justify-between gap-x-3"><span>{name}</span><b className="whitespace-nowrap text-xl font-extrabold tabular-nums">{manat(sum)}</b></p><span className="mt-2 block h-3.5 overflow-hidden rounded-lg bg-muted" aria-hidden><span className={cn("block h-full rounded-lg", colour)} style={{ width: `${(part / most) * 100}%` }} /></span></div>
  )
  return (
    <Block title={t("title")} testId="opening-balance">
      <div className="space-y-4">
        {bar("has", t("has"), debit, has, "bg-emerald-600")}{bar("owes", t("owes"), credit, owes, "bg-primary")}
        <div className="rounded-2xl bg-muted/60 px-4 py-3.5"><p className="text-sm text-muted-foreground">{t("difference")}</p><b className="block whitespace-nowrap text-2xl font-extrabold tabular-nums" data-testid="balance-difference">{manat(difference)}</b><p className="mt-1 text-sm leading-snug text-muted-foreground">{t(difference.startsWith("-") ? "less" : "text")}</p></div>
      </div>
    </Block>
  )
}

function FromExcel({ home }: { home: OpeningHome }) {
  const t = useTranslations("erpWork.opening.excel")
  const modules = useOrgModules()
  const link = (href: string, name: string, testId: string) => <Button asChild variant="outline" className="min-h-11"><Link href={href} data-testid={testId}>{name}</Link></Button>
  return (
    <Block title={t("title")} testId="opening-excel">
      <p className="mb-3.5 text-sm leading-snug text-muted-foreground">{t("text")}</p>
      <div className="flex flex-wrap gap-2">
        {modules.has("warehouse") && link(`${DOCUMENT_PAGES.opening}/new`, t("goods"), "excel-goods")}
        {link(`${sectionPage("suppliers", home.legalEntityId)}&file=1`, t("suppliers"), "excel-suppliers")}{link(`${sectionPage("customers", home.legalEntityId)}&file=1`, t("customers"), "excel-customers")}
      </div>
    </Block>
  )
}
