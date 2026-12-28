"use client"

/**
 * «Всё ли в учёте в порядке?» — «Экспресс-проверка» (ERP card 048; rules D-7.12–D-7.15; the owner approved the drawing on 28.12): what the last run found, each
 * place with one button to where it is put right, what was asked by the groups, and the night that asks by itself. «Таблица» is the program's own form.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2 } from "lucide-react"
import { usePageBrand } from "@/components/brand-context"
import { BRAND_NAME } from "@/lib/brand"
import { useExpressCheck, type ExpressAnswer, type ExpressWork } from "@/components/erp/express-check-state"
import { ledgerAddress, REPORTS_PAGE } from "@/components/erp/ledger-state"
import { BOOK_CHECK_PAGE, MONTH_MONEY_PAGE } from "@/components/erp/month-checks"
import { Failed } from "@/components/erp/month-close-parts"
import { MonthField, useMonthName } from "@/components/erp/month-field"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, LookSwitch, Picture, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { BOOK_PAGES, ofAccounting } from "@/lib/erp/documents"
import { EXPRESS_GROUP_KEYS, EXPRESS_GROUPS, EXPRESS_KEYS, foundFirst, groupOf, type ExpressGroup, type ExpressKey, type ExpressPlace, type ExpressResult } from "@/lib/erp/express-check"
import type { ExpressPage, ExpressRun } from "@/lib/erp/express-check-store"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { lastDayOf } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

const PICTURE: Record<ExpressKey, string> = {
  policy: "manual", policyStable: "accounting/term", policyVat: "accounting/tax", signers: "organization", chart: "chart", opening: "opening", toClose: "writeoff", sides: "party", pairs: "manual",
  drafts: "draft", negative: "negative", eqaime: "eqaime", money: "accounting/bank", accounts: "chart", books: "turnover", vat: "vat", returns: "accounting/refund", invoices: "sale",
}
/** The three groups of the program nobody has read yet stand in one line. */
const SHELVES: readonly { groups: readonly ExpressGroup[]; key: "policy" | "state" | "own" | "later"; picture: string }[] = [
  { key: "policy", groups: ["policy"], picture: "manual" }, { key: "state", groups: ["state"], picture: "chart" }, { key: "own", groups: ["own"], picture: "count" }, { key: "later", groups: ["cash", "salesBook", "purchaseBook"], picture: "accounting/cash" },
]
type Of = Pick<ExpressPage, "legalEntityId" | "month">
const address = (page: string, words: Record<string, string>) => `${page}?${new URLSearchParams(words)}`
/** Where a check is put right; null — the places themselves are opened under it. */
function pageOf({ key, places, note }: ExpressResult, of: Of): string | null {
  const organization = { [ORGANIZATION_PARAM]: of.legalEntityId }, period = { from: `${of.month}-01`, to: lastDayOf(of.month), organization: of.legalEntityId }
  switch (key) {
    case "policy": case "policyStable": return address("/accounting/settings/policy", organization)
    case "signers": return `/accounting/settings/organizations/${of.legalEntityId}`
    case "chart": return "/accounting/settings/chart"
    case "opening": return note === "draft" ? address("/accounting/settings/opening", organization) : address("/accounting/settings/opening/check", organization)
    case "toClose": return places.length === 1 ? ledgerAddress("card", { ...period, settings: { ...NO_SETTINGS, account: places[0].id } }) : ledgerAddress("balance", { ...period, settings: NO_SETTINGS })
    case "sides": return places.length === 1 ? ledgerAddress("account", { ...period, settings: { ...NO_SETTINGS, account: places[0].id } }) : null
    case "negative": return address("/warehouse/reports/negative", organization)
    case "eqaime": return address("/accounting/eqaime", organization)
    case "money": return address(MONTH_MONEY_PAGE, { ...organization, month: of.month })
    case "accounts": return "/accounting/not-reflected"
    case "books": return address(BOOK_CHECK_PAGE, { from: period.from, to: period.to, ...organization })
    case "vat": return address("/accounting/vat", { ...organization, month: of.month })
    default: return null
  }
}
/** A place opened by itself: a document in its section, an invoice where «Финансы» are, an account as its card. */
function usePlaceAddress(of: Of) {
  const { has } = useOrgModules()
  return (one: ExpressPlace): string | null => {
    if (one.kind === "name") return null
    if (one.kind === "invoice") return has("finance") ? `/invoices/${one.id}` : null
    if (one.kind === "account") return ledgerAddress("account", { from: `${of.month}-01`, to: lastDayOf(of.month), organization: of.legalEntityId, settings: { ...NO_SETTINGS, account: one.id } })
    return has("warehouse") || ofAccounting(one.kind) ? `${BOOK_PAGES[one.kind]}/${one.id}` : null
  }
}

/** What is said of a check: its name while it is in order, and what was found where it is not. */
function useSaying(now: string) {
  const t = useTranslations("erpWork.express.checks")
  const { day } = useDays(now.slice(0, 10), true)
  return (one: ExpressResult): { title: string; text: string } => {
    const roles = one.key === "signers" ? one.places.map((place) => t(`signers.roles.${place.id as "director"}`)).join(", ") : ""
    const named = one.places.filter((place) => place.name || place.number)
    const names = named.slice(0, 2).map((place) => (one.key === "toClose" ? place.number : one.key === "invoices" ? place.number : place.name || place.number)).join(", ")
    const values = {
      count: one.count, note: one.note || "none", names, more: Math.max(0, one.count - Math.min(2, named.length)), who: roles, sum: one.sum === null ? "" : manat(one.sum), day: one.day ? day(one.day) : "",
      late: one.day !== null && one.day < now.slice(0, 10) ? "yes" : "no", place: one.places[0]?.name ?? "", number: one.places[0]?.number ?? "", placeSum: one.places[0]?.sum ? manat(one.places[0].sum) : "",
    }
    return one.state === "fine" ? { title: t(`${one.key}.name`), text: t(`${one.key}.fine`, values) } : { title: t(`${one.key}.found`, values), text: t(`${one.key}.text`, values) }
  }
}

export function ExpressCheckPage() {
  const t = useTranslations("erpWork.express")
  const guide = useScreenGuide("express")
  const [look, setLook] = useLook()
  const work = useExpressCheck()
  const { answer, express, failed } = work
  const [choosing, setChoosing] = useState(false)
  const frame = (inside: ReactNode) => (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="express-check">
      <Link href={REPORTS_PAGE} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      {inside}
    </div>
  )
  if (!answer || !look) return frame(failed ? <Failed text={failed} /> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>)
  if (!express) return frame(<Block><p className="text-muted-foreground" data-testid="express-no-organization">{t("noOrganization")}</p></Block>)
  const asked = EXPRESS_KEYS.length - express.settings.skipped.length
  const parts = { work, answer, express, choosing, setChoosing }
  return frame(
    <>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 items-center gap-4"><Picture name="count" size="lg" />
            <div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight tracking-tight @[40rem]:text-3xl" data-testid="express-title">{t(look === "sheet" ? "sheet.title" : "title")}</h1>
              <p className="text-muted-foreground">{look === "sheet" ? t("questions", { count: asked }) : t("text", { count: asked })}</p><GuideButton guide={guide} /></div></div>
          <LookSwitch look={look} onChange={setLook} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <MonthField value={express.month} onChange={(month) => work.choose({ month })} label={t(look === "sheet" ? "sheet.period" : "month")} testId="express-month" disabled={work.busy !== ""} />
          {answer.legalEntities.length > 1 && <select value={express.legalEntityId} aria-label={t("organization")} disabled={work.busy !== ""} onChange={(event) => work.choose({ organization: event.target.value })} className="h-10 max-w-full rounded-lg border border-input bg-card px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="express-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>}
          {answer.mayRun
            ? <Button className="ml-auto min-h-12 px-7 text-base max-sm:ml-0 max-sm:w-full" disabled={work.busy !== "" || asked === 0} onClick={() => void work.run()} data-testid="express-run">{work.busy === "run" && <Loader2 className="size-4 animate-spin" aria-hidden />}{t(work.busy === "run" ? "running" : look === "sheet" ? "sheet.run" : "run")}</Button>
            : <span className="ml-auto text-sm text-muted-foreground max-sm:ml-0" data-testid="express-read-only">{t("readOnly")}</span>}
        </div>
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      {choosing && look === "simple" && <Choose work={work} express={express} onClose={() => setChoosing(false)} />}
      {look === "sheet" ? <Sheet {...parts} /> : <Simple {...parts} />}
    </>,
  )
}
interface Parts { work: ExpressWork; answer: ExpressAnswer; express: ExpressPage; choosing: boolean; setChoosing: (open: boolean) => void }

/** «Проверено сегодня, 03:10, ночью». */
function Moment({ run, now }: { run: ExpressRun; now: string }) {
  const t = useTranslations("erpWork.express")
  const { moment } = useDays(now.slice(0, 10), true)
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="express-when">{t(run.night ? "whenNight" : run.authorName ? "whenBy" : "when", { moment: moment(run.at), name: run.authorName })}{run.old && <Tag tone="hot" testId="express-old">{t("old")}</Tag>}</span>
}

function Simple({ work, answer, express, choosing, setChoosing }: Parts) {
  const t = useTranslations("erpWork.express")
  const month = useMonthName()
  const { run } = express
  // What is no longer asked leaves the screen at once; what is asked anew waits for the next run.
  const results = askedOf(express), hot = foundFirst(results), fine = results.filter((one) => one.state === "fine")
  const [shown, setShown] = useState(false)
  return (
    <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <Block className="min-w-0" testId="express-found">
        {!run ? <>
          <div className="flex flex-wrap items-center gap-4"><Picture name="count" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-xl font-extrabold leading-tight">{t("never", { month: month(express.month).replace(/ г\.$/, "") })}</h2><p className="mt-1 leading-snug text-muted-foreground">{t(answer.mayRun ? "neverText" : "neverRead")}</p></div></div>
          <div className="mt-5 grid gap-x-8 gap-y-5 border-t pt-4 @[40rem]:grid-cols-2 @[78rem]:grid-cols-3" data-testid="express-questions">
            {SHELVES.filter((shelf) => shelf.key !== "later").map((shelf) => (
              <div key={shelf.key} className="min-w-0"><h3 className="mb-2.5 flex items-center gap-2.5 font-bold leading-snug"><Picture name={shelf.picture} size="sm" />{t(`shelves.${shelf.key}.name`)}</h3>
                <ul className="grid gap-2">{shelf.groups.flatMap((group) => [...EXPRESS_GROUPS[group]] as ExpressKey[]).filter((key) => !express.settings.skipped.includes(key)).map((key) => <li key={key} className="flex items-start gap-2.5 leading-snug"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />{t(`checks.${key}.name`)}</li>)}</ul></div>
            ))}
          </div>
        </> : <>
          <div className="mb-4 flex items-center gap-3.5">
            <span className={cn("grid size-14 shrink-0 place-items-center rounded-full text-2xl font-extrabold tabular-nums", hot.length ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "bg-emerald-600/12 text-emerald-700 dark:text-emerald-300")} data-testid="express-count">{hot.length || <Check className="size-7" aria-hidden />}</span>
            <div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight">{hot.length ? t("look", { count: hot.length }) : t("allFine")}</h2><p className="text-sm text-muted-foreground"><Moment run={run} now={answer.now} /></p></div>
          </div>
          <ul className="grid gap-2.5">{hot.map((one) => <Hot key={one.key} one={one} of={express} now={answer.now} />)}</ul>
          {fine.length > 0 && (
            <div className="mt-2.5 rounded-2xl bg-emerald-600/10 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"><b>{t("inOrder", { count: fine.length })}</b><button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className={cn("min-h-9 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid="express-fine-show">{t(shown ? "hide" : "show")}</button></div>
              {shown && <ul className="mt-2 grid gap-x-6 gap-y-2.5 border-t border-emerald-700/20 pt-3 @[40rem]:grid-cols-2" data-testid="express-fine">{fine.map((one) => <Fine key={one.key} one={one} now={answer.now} />)}</ul>}
            </div>
          )}
        </>}
      </Block>
      <div className="grid min-w-0 gap-4">
        <Block title={t(run ? "asked" : "toAsk")} testId="express-asked">
          <ul className="grid gap-2.5">{SHELVES.map((shelf) => <Shelf key={shelf.key} shelf={shelf} results={results} ran={run !== null} />)}</ul>
          {answer.mayRun && <button type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)} className={cn("mt-3 min-h-10 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid="express-choose">{t("choose")}</button>}
        </Block>
        <Night work={work} express={express} may={answer.mayNight} />
      </div>
    </div>
  )
}

const GROUND = { look: "bg-primary/8", stops: "bg-destructive/8", error: "bg-destructive/8" } as const
function Hot({ one, of, now }: { one: ExpressResult; of: Of; now: string }) {
  const t = useTranslations("erpWork.express")
  const { has } = useOrgModules()
  const placeOf = usePlaceAddress(of)
  const [open, setOpen] = useState(false)
  const { title, text } = useSaying(now)(one)
  const page = one.key === "negative" && !has("warehouse") ? null : pageOf(one, of)
  const there = page ?? (one.places.length === 1 && one.count === 1 ? placeOf(one.places[0]) : null)
  const word = t(`checks.${one.key}.do`)
  return (
    <li className={cn("rounded-2xl p-3.5", GROUND[one.state as keyof typeof GROUND])} data-testid={`express-${one.key}`} data-state={one.state}>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <Picture name={PICTURE[one.key]} />
        <div className="min-w-0 flex-1 basis-52"><p className="break-words text-[1.05rem] font-bold leading-snug">{title}</p><p className="break-words text-sm leading-snug text-muted-foreground">{text}</p></div>
        {there
          ? <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href={there} data-testid={`express-go-${one.key}`}>{word}</Link></Button>
          : one.places.length > 0 && <Button variant="outline" aria-expanded={open} className="min-h-11 bg-card max-sm:w-full" onClick={() => setOpen(!open)} data-testid={`express-go-${one.key}`}>{open ? t("hide") : word}</Button>}
      </div>
      {open && !there && <Places one={one} of={of} now={now} />}
    </li>
  )
}
function Places({ one, of, now }: { one: ExpressResult; of: Of; now: string }) {
  const t = useTranslations("erpWork.express")
  const kinds = useTranslations("erpDocuments.kinds")
  const placeOf = usePlaceAddress(of)
  const { day } = useDays(now.slice(0, 10), true)
  return (
    <ul className="mt-3 grid gap-2" data-testid={`express-places-${one.key}`}>
      {one.places.map((place, index) => {
        const there = placeOf(place)
        const title = place.kind === "name" ? place.name : place.kind === "account" ? `${place.number} ${place.name}` : t("document", { kind: place.kind === "invoice" ? t("invoice") : kinds(place.kind), number: place.number, day: day(place.date) })
        return (
          <li key={`${place.kind}-${place.id}-${index}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl bg-card px-3.5 py-2.5">
            <div className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{title}</b>{place.kind !== "name" && place.kind !== "account" && place.name && <span className="block break-words text-sm leading-snug text-muted-foreground">{place.name}</span>}</div>
            {place.sum !== null && <b className="whitespace-nowrap tabular-nums">{figure(place.sum)}</b>}
            {there && <Button asChild variant="outline" className="min-h-10 bg-card"><Link href={there}>{t("open")}</Link></Button>}
          </li>
        )
      })}
      {one.count > one.places.length && <li className="px-3.5 text-sm text-muted-foreground">{t("rest", { count: one.count - one.places.length })}</li>}
    </ul>
  )
}
function Fine({ one, now }: { one: ExpressResult; now: string }) {
  const { title, text } = useSaying(now)(one)
  return <li className="flex items-start gap-2.5" data-testid={`express-fine-${one.key}`}><Check className="mt-0.5 size-4.5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden /><span className="min-w-0"><span className="block break-words font-semibold leading-snug">{title}</span>{text && <span className="block break-words text-sm leading-snug text-muted-foreground">{text}</span>}</span></li>
}

/** One group: how many of its checks are in order, a piece of the bar for each. */
function Shelf({ shelf, results, ran }: { shelf: (typeof SHELVES)[number]; results: readonly ExpressResult[]; ran: boolean }) {
  const t = useTranslations("erpWork.express")
  const own = results.filter((one) => shelf.groups.includes(groupOf(one.key))), fine = own.filter((one) => one.state === "fine").length
  const pieces = [...own].sort((a, b) => Number(a.state !== "fine") - Number(b.state !== "fine"))
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3" data-testid={`express-shelf-${shelf.key}`}>
      <Picture name={shelf.picture} size="sm" />
      <span className="min-w-0 flex-1"><b className="block leading-snug">{t(`shelves.${shelf.key}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`shelves.${shelf.key}.text`)}</span>
        <span className="mt-1.5 flex gap-1" aria-hidden>{pieces.length ? pieces.map((one) => <span key={one.key} className={cn("h-2 flex-1 rounded-full", one.state === "fine" ? "bg-emerald-600" : one.state === "look" ? "bg-orange-600" : "bg-destructive")} />) : <span className="h-2 flex-1 rounded-full bg-border" />}</span></span>
      <b className={cn("whitespace-nowrap tabular-nums", own.length && fine < own.length ? "text-orange-800 dark:text-orange-300" : own.length ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{ran && own.length ? t("of", { fine, all: own.length }) : "—"}</b>
    </li>
  )
}

/** «Список возможных проверок» with «Предмет контроля» under each: across the whole page, a column for a group. */
function Choose({ work, express, onClose }: { work: ExpressWork; express: ExpressPage; onClose: () => void }) {
  const t = useTranslations("erpWork.express")
  const { skipped } = express.settings
  const flip = (key: ExpressKey) => void work.keep({ skipped: skipped.includes(key) ? skipped.filter((one) => one !== key) : [...skipped, key] })
  return (
    <section ref={shownAt} tabIndex={-1} className={cn(BLOCK, "scroll-mt-20 focus:outline-none")} aria-label={t("choose")} data-testid="express-list">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3"><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("choose")}</h2><p className="text-sm leading-snug text-muted-foreground">{t("chooseText")}</p></div><Button variant="outline" className="min-h-11 max-sm:w-full" onClick={onClose} data-testid="express-chosen">{t("chosen")}</Button></div>
      <div className="grid items-start gap-x-8 gap-y-6 @[46rem]:grid-cols-2 @[70rem]:grid-cols-3">
      {SHELVES.filter((shelf) => shelf.key !== "later").map((shelf) => (
        <fieldset key={shelf.key} className="grid min-w-0 gap-2.5" disabled={work.busy !== ""}>
          <legend className="mb-2.5 font-bold">{t(`shelves.${shelf.key}.name`)}</legend>
          {shelf.groups.flatMap((group) => [...EXPRESS_GROUPS[group]] as ExpressKey[]).map((key) => (
            <label key={key} className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" checked={!skipped.includes(key)} onChange={() => flip(key)} className="mt-1 size-4.5 shrink-0 accent-orange-600" data-testid={`express-ask-${key}`} />
              <span className="min-w-0"><span className="block font-semibold leading-snug">{t(`checks.${key}.name`)}</span><span className="block text-sm leading-snug text-muted-foreground">{t(`checks.${key}.about`)}</span></span>
            </label>
          ))}
        </fieldset>
      ))}
      </div>
    </section>
  )
}
/** The panel opens over what the person was reading: the page goes to it. */
const shownAt = (node: HTMLElement | null) => { node?.scrollIntoView?.({ block: "nearest" }); node?.focus({ preventScroll: true }) }
/** The answers of the last run to what is still asked. */
const askedOf = ({ run, settings }: ExpressPage): ExpressResult[] => (run?.results ?? []).filter((one) => !settings.skipped.includes(one.key))

function Night({ work, express, may }: { work: ExpressWork; express: ExpressPage; may: boolean }) {
  const t = useTranslations("erpWork.express")
  const on = express.settings.nightly
  return (
    <section className={BLOCK} data-testid="express-night">
      <button type="button" role="switch" aria-checked={on} disabled={!may || work.busy !== ""} onClick={() => void work.keep({ nightly: !on })} data-testid="express-nightly" className="flex w-full items-center gap-4 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default">
        <span className="min-w-0 flex-1"><b className="block text-lg leading-tight">{t("night.name")}</b><span className="mt-1 block text-sm leading-snug text-muted-foreground">{t(may ? "night.text" : on ? "night.on" : "night.off")}</span></span>
        <span aria-hidden className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", on ? "bg-emerald-600" : "bg-muted-foreground/30")}><span className={cn("absolute top-1 size-5 rounded-full bg-white shadow transition-[left] motion-reduce:transition-none", on ? "left-6" : "left-1")} /></span>
      </button>
      {express.missed && <p className="mt-3 rounded-xl bg-primary/10 px-3.5 py-2.5 text-sm font-medium leading-snug" role="status" data-testid="express-missed">{t("night.missed")}</p>}
    </section>
  )
}

/** The form of the program: the five groups, ours the last, the errors of each check under it; «Показать настройки» with «Предмет контроля». */
function Sheet({ work, answer, express, choosing, setChoosing }: Parts) {
  const t = useTranslations("erpWork.express"), s = useTranslations("erpWork.express.sheet")
  const { brand } = usePageBrand()
  const { run, settings } = express
  const [about, setAbout] = useState<ExpressKey>("policy")
  const flip = (key: ExpressKey) => void work.keep({ skipped: settings.skipped.includes(key) ? settings.skipped.filter((one) => one !== key) : [...settings.skipped, key] })
  const groupName = (group: ExpressGroup) => s(`groups.${group}`, { brand: BRAND_NAME[brand] })
  return (
    <div className={cn("grid items-start gap-4", choosing && "@[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]")}>
      <section className="min-w-0 rounded-xl border bg-card" data-testid="express-sheet">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3"><h2 className="font-semibold">{express.legalEntityName}</h2><span className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">{run ? <Moment run={run} now={answer.now} /> : t("never", { month: "" })}{answer.mayRun && <Button variant="outline" size="sm" className="bg-card" aria-expanded={choosing} onClick={() => setChoosing(!choosing)} data-testid="express-settings">{s(choosing ? "hideSettings" : "showSettings")}</Button>}</span></div>
        {EXPRESS_GROUP_KEYS.map((group) => (
          <div key={group} className="border-b last:border-b-0" data-testid={`express-group-${group}`}>
            <h3 className="bg-muted/60 px-4 py-2 font-semibold">{groupName(group)}</h3>
            {EXPRESS_GROUPS[group].length === 0 ? <p className="px-4 py-2.5 text-sm text-muted-foreground">{s("empty")}</p> : (
              <ul className="divide-y">{(EXPRESS_GROUPS[group] as readonly ExpressKey[]).map((key) => <Row key={key} name={key} one={askedOf(express).find((result) => result.key === key)} of={express} now={answer.now} />)}</ul>
            )}
          </div>
        ))}
      </section>
      {choosing && (
        <section className="min-w-0 rounded-xl border bg-card" data-testid="express-sheet-settings">
          <h2 className="border-b px-4 py-3 font-semibold">{s("list")}</h2>
          <fieldset disabled={work.busy !== ""} className="grid gap-1 px-4 py-3">
            {EXPRESS_GROUP_KEYS.map((group) => (
              <div key={group}><p className="py-1.5 font-semibold">{groupName(group)}</p>
                {(EXPRESS_GROUPS[group] as readonly ExpressKey[]).map((key) => (
                  <label key={key} onMouseEnter={() => setAbout(key)} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm leading-snug", about === key && "bg-muted")}><input type="checkbox" checked={!settings.skipped.includes(key)} onFocus={() => setAbout(key)} onChange={() => flip(key)} className="mt-0.5 size-4 shrink-0 accent-orange-600" data-testid={`express-sheet-ask-${key}`} />{s(`names.${key}`)}</label>
                ))}</div>
            ))}
          </fieldset>
          <div className="border-t px-4 py-3" aria-live="polite"><p className="font-semibold">{s("subject")}</p><p className="mt-1 text-sm leading-snug text-muted-foreground" data-testid="express-subject">{t(`checks.${about}.about`)}</p></div>
        </section>
      )}
    </div>
  )
}
function Row({ name, one, of, now }: { name: ExpressKey; one: ExpressResult | undefined; of: Of; now: string }) {
  const t = useTranslations("erpWork.express"), s = useTranslations("erpWork.express.sheet")
  const { has } = useOrgModules()
  const say = useSaying(now)
  const [open, setOpen] = useState(false)
  const hot = one && one.state !== "fine"
  const page = hot ? (name === "negative" && !has("warehouse") ? null : pageOf(one, of)) : null
  return (
    <li className="px-4 py-2.5" data-testid={`express-row-${name}`} data-state={one?.state ?? "none"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={cn("inline-block size-2.5 shrink-0 rounded-full", !one ? "bg-border" : one.state === "fine" ? "bg-emerald-600" : one.state === "look" ? "bg-orange-600" : "bg-destructive")} aria-hidden />
        <span className={cn("min-w-0 flex-1 basis-64 leading-snug", hot && "font-semibold")}>{s(`names.${name}`)}</span>
        <span className={cn("text-sm", hot ? "font-semibold" : "text-muted-foreground")}>{!one ? s("notAsked") : hot ? s("errors", { count: one.count }) : s("noErrors")}</span>
        {hot && one.places.length > 0 && name !== "signers" && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("min-h-8 text-sm font-semibold hover:underline", GO)} data-testid={`express-more-${name}`}>{t(open ? "hide" : "show")}</button>}
        {page && <Button asChild variant="outline" size="sm" className="bg-card"><Link href={page}>{t("open")}</Link></Button>}
      </div>
      {hot && <p className="mt-1 pl-5.5 text-sm leading-snug text-muted-foreground">{(({ title, text }) => (text ? `${title}. ${text}` : title))(say(one))}</p>}
      {open && hot && <Places one={one} of={of} now={now} />}
    </li>
  )
}
