"use client"

/**
 * «Köhnə proqramla tutuşdurma» (ERP card 042a; rules A-76, O-03, I-09; the owner's pictures docs/mockups/erp-opening-check): what the previous program has beside
 * what was entered here, account by account, what to do about each difference, and the signature under it. «Cədvəl» is the same by the chart, debit and credit.
 */
import { useState, type ChangeEvent } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, FileUp, Loader2, Printer } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { useOpeningCheck, type OpeningCheckWork } from "@/components/erp/opening-check-state"
import { Back, BeginSteps, Failed, Page, SectionHead, unbroken, useWholeDay, Waiting } from "@/components/erp/opening-parts"
import { homePage, sectionPage, startPage, vatQuestionsPage } from "@/components/erp/opening-state"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { Block, BLOCK, LookSwitch, Picture, Tag, useDays, useLook, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { differs, isVatAccount, shownFigure, type CheckRow, type CheckThing } from "@/lib/erp/opening-check"
import { totalOf } from "@/lib/erp/opening-balances"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import { cn } from "@/lib/utils"

const DRAWING: Record<CheckThing, readonly [PictureFolder, string]> = {
  goods: ["warehouse", "stock"], cash: ["accounting", "cash"], bank: ["accounting", "bank"], deposit: ["accounting", "vatacc"], customers: ["warehouse", "sale"], inputVat: ["warehouse", "vat"], splitVat: ["warehouse", "vat"],
  advanceOut: ["accounting", "pay"], suppliers: ["warehouse", "party"], advanceIn: ["accounting", "in"], budget: ["accounting", "tax"],
}
const COLUMNS = "@[46rem]:grid-cols-[2.75rem_minmax(0,1fr)_10rem_8rem_7.5rem]"
const SHOWN_MARKS = 16

export function OpeningCheckPage() {
  const t = useTranslations("erpWork.opening")
  const [organization] = useLegalEntityFilter()
  const [look, setLook] = useLook()
  const work = useOpeningCheck(organization)
  const { data, check, failed, code } = work
  if (!organization || code === "OPENING_DAY_REQUIRED") return <Page><Back href="/accounting">{t("backToBooks")}</Back><section className={BLOCK}><p data-testid="check-no-day">{t("noDay")} <Link href={organization ? homePage(organization) : homePage("").split("?")[0]} className={cn("font-semibold hover:underline", GO)}>{t("chooseDay")}</Link></p></section></Page>
  if (!data || !check || !look) return <Page><Back href="/accounting">{t("backToBooks")}</Back>{failed ? <Failed text={failed} /> : <Waiting />}</Page>
  return (
    <Page>
      <Back href="/accounting">{t("backToBooks")}</Back>
      <CheckHead check={check} at="check" looks={<LookSwitch look={look} onChange={setLook} />} />
      <Failed text={failed} />
      {look === "sheet" ? <CheckSheet work={work} check={check} mayWrite={data.mayWrite} maySign={data.maySign} /> : (
        <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
          <CheckList work={work} check={check} mayWrite={data.mayWrite} />
          <div className="grid gap-4"><Agreement work={work} check={check} /><Signing work={work} check={check} maySign={data.maySign} /></div>
        </div>
      )}
    </Page>
  )
}

/** The head the comparison and the start share. */
export function CheckHead({ check, at, looks }: { check: OpeningCheck; at: "check" | "start"; looks?: React.ReactNode }) {
  const t = useTranslations("erpWork.opening")
  const wholeDay = useWholeDay()
  return (
    <section className={cn(BLOCK, "space-y-4")}>
      <SectionHead picture="opening" title={t("title")} guide={at === "check" ? "openingCheck" : "openingStart"} looks={looks} text={<>{check.legalEntityName} · <span data-testid="opening-day">{wholeDay(check.openingOn)}</span></>} />
      {check.state === "setup" && <BeginSteps at={at} organization={check.legalEntityId} finished={[...(check.hasBalances ? (["enter"] as const) : []), ...(check.signature?.holds ? (["check"] as const) : [])]} />}
    </section>
  )
}

function LoadButton({ work }: { work: OpeningCheckWork }) {
  const t = useTranslations("erpWork.opening.check")
  const [read, setRead] = useState<number | null>(null)
  const picked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) { setRead(null); setRead(await work.load(file)) }
  }
  return (
    <span className="grid justify-items-end gap-1 max-sm:w-full max-sm:justify-items-stretch">
      <Button asChild variant="outline" className="min-h-11"><label className={work.busy ? "pointer-events-none opacity-60" : "cursor-pointer"}>{work.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileUp className="size-4" aria-hidden />} {t("load")}<input type="file" accept=".xlsx,.csv" className="sr-only" onChange={(event) => void picked(event)} disabled={work.busy} data-testid="check-file" /></label></Button>
      {read !== null && <span className="text-sm text-muted-foreground" role="status" data-testid="check-file-read">{t("loaded", { count: read })}</span>}
    </span>
  )
}

/** What the row is called: a thing everyone knows, or the account's own name. */
function useRowName() {
  const t = useTranslations("erpWork.opening.check.things")
  return (row: Pick<CheckRow, "thing" | "name">) => (row.thing ? t(row.thing) : row.name)
}

function CheckList({ work, check, mayWrite }: { work: OpeningCheckWork; check: OpeningCheck; mayWrite: boolean }) {
  const t = useTranslations("erpWork.opening.check")
  const nameOf = useRowName()
  const { rows, more, others, saving } = work
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const { day } = useDays()
  const part = (side: "has" | "owes") => {
    const some = rows.filter((row) => row.side === side)
    return some.length > 0 && (
      <div data-testid={`check-${side}`}>
        <div className={cn("grid items-end gap-x-3.5 pb-1.5 pt-4", COLUMNS)}><h3 className="text-lg font-bold leading-tight @[46rem]:col-span-2">{t(side)}</h3>{(["old", "here", "difference"] as const).map((one) => <span key={one} className="hidden text-right text-sm text-muted-foreground @[46rem]:block">{t(one)}</span>)}</div>
        <ul className="space-y-1">{some.map((row) => <Row key={row.account} work={work} row={row} mayWrite={mayWrite} />)}</ul>
      </div>
    )
  }
  return (
    <section className={BLOCK} data-testid="check-list">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72"><h2 className="text-xl font-bold leading-tight">{t("title")}</h2><p className="leading-snug text-muted-foreground">{t("text", { day: day(check.openingOn) })}</p></div>
        {mayWrite && <LoadButton work={work} />}
      </div>
      {!rows.length && <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-3.5 leading-snug" data-testid="check-empty">{t("empty")}</p>}
      {part("has")}{part("owes")}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {mayWrite && more.length > 0 && <Button variant="outline" className="min-h-10" aria-expanded={adding} onClick={() => setAdding((before) => !before)} data-testid="check-add">+ {t("add")}</Button>}
        {saving !== "idle" && <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground" role="status" data-testid="check-saving">{saving === "saving" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />} {t(saving)}</span>}
      </div>
      {adding && more.length > 0 && <div className="mt-2 flex flex-wrap gap-2 rounded-2xl bg-muted/60 p-3" data-testid="check-more">{more.map((one) => <Button key={one.account} variant="outline" className="min-h-10 bg-card" onClick={() => { work.add(one.account); setAdding(false) }} data-testid={`check-add-${one.account}`}>{nameOf(one)}</Button>)}</div>}
      {others.length > 0 && (
        <div className="mt-3 rounded-2xl bg-muted/60 px-4 py-3" data-testid="check-others">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 flex-1 basis-60 leading-snug">{t("others", { count: others.length })}</p><button type="button" onClick={() => setOpen((before) => !before)} aria-expanded={open} className={cn("min-h-10 font-semibold hover:underline", GO)} data-testid="check-others-open">{t(open ? "hide" : "show")}</button></div>
          {open && <ul className="mt-1 divide-y border-t text-sm">{others.map((one) => <li key={one.account} className="flex flex-wrap justify-between gap-x-3 py-2"><span className="min-w-0 break-words"><b>{one.account}</b> {one.name}</span><span className="whitespace-nowrap tabular-nums">{figure(one.balance)}</span></li>)}</ul>}
        </div>
      )}
    </section>
  )
}

function Row({ work, row, mayWrite }: { work: OpeningCheckWork; row: OpeningCheckWork["rows"][number]; mayWrite: boolean }) {
  const t = useTranslations("erpWork.opening.check")
  const nameOf = useRowName()
  const [folder, picture] = row.thing ? DRAWING[row.thing] : (["warehouse", "chart"] as const)
  const said = work.typed[row.account]
  const text = said ? (said.side === row.side ? said.text : `-${said.text}`) : ""
  const off = !row.wrong && differs(row)
  // On the side of the account: a plus — more is entered here than the previous program has.
  const over = shownFigure(row, row.difference)
  const unsaid = row.old === null && !row.wrong
  return (
    <li className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2 py-2", COLUMNS, off && !unsaid ? "-mx-3 rounded-2xl bg-primary/8 px-3" : "border-b border-border/70")} data-testid={`check-row-${row.account}`}>
      <Picture name={picture} from={folder} size="sm" />
      <span className="min-w-0"><b className="block break-words leading-snug">{nameOf(row)}</b><span className="block text-sm text-muted-foreground">{t("account", { code: row.account })}</span></span>
      <span className="@max-[46rem]:order-last @max-[46rem]:col-span-2"><label className="block"><span className="text-xs text-muted-foreground @[46rem]:sr-only">{t("old")}</span>
        <Input value={text} onChange={(event) => work.type(row, event.target.value)} onBlur={() => work.leave(row.account)} disabled={!mayWrite} inputMode="decimal" placeholder="0,00" aria-invalid={row.wrong} aria-label={`${nameOf(row)}: ${t("old")}`} className={cn("text-right tabular-nums", row.wrong && "border-destructive")} data-testid={`check-old-${row.account}`} /></label></span>
      <span className="text-right @max-[46rem]:order-last"><span className="block text-xs text-muted-foreground @[46rem]:sr-only">{t("here")}</span><b className="whitespace-nowrap tabular-nums" data-testid={`check-here-${row.account}`}>{figure(shownFigure(row, row.entered))}</b></span>
      <span className="text-right" data-testid={`check-state-${row.account}`}>
        {row.wrong ? <span className="text-sm font-semibold text-destructive">{t("notNumber")}</span> : unsaid ? <Tag>{t("unsaid")}</Tag> : off ? <><b className={cn("block whitespace-nowrap tabular-nums", GO)}>{over.startsWith("-") ? "− " : "+ "}{figure(over.replace("-", ""))}</b><span className="block text-sm leading-tight text-muted-foreground">{t(over.startsWith("-") ? "less" : "over")}</span></> : <Tag tone="good">{t("agrees")}</Tag>}
      </span>
    </li>
  )
}

/** How many agree, and where to look for each that does not. */
function Agreement({ work, check }: { work: OpeningCheckWork; check: OpeningCheck }) {
  const t = useTranslations("erpWork.opening.check")
  const nameOf = useRowName()
  const modules = useOrgModules()
  const { rows, counts, differing } = work
  // The VAT is asked about once: the sums to decide on stand in one line, the difference of its account among them.
  const asks = check.questions.some((one) => one.kind === "paid" && one.decision === null)
  const said = differing.filter((row) => row.old !== null && !(asks && isVatAccount(row.account)))
  const organization = check.legalEntityId
  const open = check.questions.filter((one) => one.decision === null)
  const pageOf = (row: CheckRow): string | null => {
    switch (row.thing) {
      case "goods": return modules.has("warehouse") ? DOCUMENT_PAGES.opening : null
      case "cash": case "bank": case "deposit": return sectionPage("money", organization)
      case "customers": case "advanceIn": return sectionPage("customers", organization)
      case "suppliers": case "advanceOut": return sectionPage("suppliers", organization)
      case "inputVat": case "splitVat": return vatQuestionsPage(organization)
      case "budget": return sectionPage("budget", organization)
      default: return null
    }
  }
  if (!rows.length) return null
  const marks = [...rows].sort((a, b) => Number(a.old === null || differs(a)) - Number(b.old === null || differs(b)))
  return (
    <Block title={counts.agreed === counts.compared ? t("allAgree") : t("agreed", { agreed: counts.agreed, compared: counts.compared })} testId="check-agreement">
      {rows.length <= SHOWN_MARKS
        ? <div className="flex gap-1.5" aria-hidden data-testid="check-marks">{marks.map((row) => <span key={row.account} className={cn("h-3.5 flex-1 rounded-md", row.old === null ? "bg-muted-foreground/25" : differs(row) ? "bg-primary" : "bg-emerald-600")} />)}</div>
        : <div className="h-3.5 overflow-hidden rounded-md bg-primary" aria-hidden data-testid="check-marks"><span className="block h-full bg-emerald-600" style={{ width: `${(counts.agreed / counts.compared) * 100}%` }} /></div>}
      {(said.length > 0 || open.length > 0) && (
        <ul className="mt-3 divide-y">
          {said.map((row) => {
            const over = shownFigure(row, row.difference), less = over.startsWith("-"), href = pageOf(row), vat = isVatAccount(row.account)
            const [folder, picture] = row.thing ? DRAWING[row.thing] : (["warehouse", "chart"] as const)
            // A difference of the VAT somebody has decided on asks nothing more.
            const decided = vat && check.questions.some((one) => one.key === row.account && one.decision !== null)
            return (
              <li key={row.account} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0" data-testid={`check-hint-${row.account}`}>
                <Picture name={picture} from={folder} size="sm" />
                <span className="min-w-0 flex-1"><b className="block leading-snug">{t(less ? "missing" : "extra", { name: nameOf(row), sum: unbroken(manat(over.replace("-", ""))) })}</b><span className="block text-sm leading-snug text-muted-foreground">{decided ? t("decided") : row.thing ? t(`hints.${row.thing}`) : t("hints.other")}</span>
                  {href && !decided && <Button asChild variant="outline" className="mt-2 min-h-10"><Link href={href} data-testid={`check-go-${row.account}`}>{t(vat ? "decide" : `go.${row.thing}`)}</Link></Button>}</span>
              </li>
            )
          })}
          {asks && (
            <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0" data-testid="check-hint-paid"><Picture name="vat" size="sm" /><span className="min-w-0 flex-1"><b className="block leading-snug">{t("questions", { count: open.length })}</b><span className="block text-sm leading-snug text-muted-foreground">{t("questionsText")}</span><Button asChild variant="outline" className="mt-2 min-h-10"><Link href={vatQuestionsPage(organization)} data-testid="check-questions">{t("decide")}</Link></Button></span></li>
          )}
        </ul>
      )}
    </Block>
  )
}

/** «Qalıqlar yoxlanıb»: who and when; with a difference — why. A balance changed since takes the signature away. */
export function Signing({ work, check, maySign, wide = false }: { work: OpeningCheckWork; check: OpeningCheck; maySign: boolean; /** Under the table: the words on the left, the button on the right. */ wide?: boolean }) {
  const t = useTranslations("erpWork.opening.check")
  const { moment } = useDays()
  const [asks, setAsks] = useState(false)
  const [reason, setReason] = useState("")
  const { signature } = check
  // Not while a figure is being kept: leaving the last field starts that, and the press would be lost. The signature waits for it by itself.
  const waits = work.busy
  const off = work.counts.differences > 0
  if (signature?.holds) return (
    <section className={cn("grid justify-items-center gap-3 rounded-2xl border border-emerald-600/25 bg-emerald-600/10 p-5 text-center", wide && "mx-auto w-full max-w-md")} data-testid="check-signed">
      <span className="grid size-14 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-7" strokeWidth={3} aria-hidden /></span>
      <h2 className="text-xl font-bold leading-tight">{t("signed")}</h2>
      <p className="leading-snug"><b className="block">{signature.signedBy}</b><span className="text-muted-foreground">{moment(signature.signedAt)}</span></p>
      {signature.differences > 0 && <p className="w-full rounded-xl bg-card px-3 py-2 text-sm leading-snug" data-testid="check-signed-reason">{t("signedWith", { count: signature.differences })} {signature.reason}</p>}
      <p className="text-sm leading-snug text-muted-foreground">{t("signedText")}</p>
      {check.state === "setup" && <Button asChild className="min-h-13 w-full text-base"><Link href={startPage(check.legalEntityId)} data-testid="check-next">{t("toStart")}</Link></Button>}
      <Button asChild variant="outline" className="min-h-11 w-full bg-card"><a href={`/api/v1/accounting/opening/check/export?organization=${encodeURIComponent(check.legalEntityId)}`} target="_blank" rel="noreferrer" data-testid="check-print"><Printer className="size-4" aria-hidden /> {t("print")}</a></Button>
    </section>
  )
  const stop = check.drafts > 0 ? t("stops.drafts", { count: check.drafts }) : check.questions.some((one) => one.decision === null) ? t("stops.vat") : work.rows.some((row) => row.wrong) ? t("stops.numbers") : null
  const press = async () => { if (off && !asks) { setAsks(true); return } if (await work.sign(reason)) { setAsks(false); setReason("") } }
  return (
    <section className={cn(BLOCK, "space-y-3", wide && "@[46rem]:grid @[46rem]:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] @[46rem]:items-center @[46rem]:gap-x-8 @[46rem]:gap-y-3 @[46rem]:space-y-0")} data-testid="check-signing">
      <div className="space-y-2">
      <h2 className="text-xl font-bold leading-tight">{t("sign")}</h2>
      {signature && <p className="rounded-xl bg-primary/10 px-3.5 py-2.5 text-sm leading-snug" data-testid="check-void">{t("void")} {signature.signedBy && t("voidBy", { name: signature.signedBy })}</p>}
      <p className="text-sm leading-snug text-muted-foreground">{!check.hasBalances && !work.rows.length ? t("signNew") : t("signText")}</p>
      </div>
      {!maySign ? <p className="font-semibold leading-snug" data-testid="check-chief">{t("chief")}</p> : (
        <div className="space-y-3">
          {stop && <p className="font-semibold leading-snug" data-testid="check-stop">{stop} {check.drafts > 0 && <Link href={homePage(check.legalEntityId)} className={cn("hover:underline", GO)}>{t("stops.open")}</Link>}</p>}
          {asks && !stop && <label className="block text-sm font-semibold">{t("why")}<Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} autoFocus className="mt-1 font-normal" placeholder={t("whyExample")} data-testid="check-reason" /></label>}
          <Button className="min-h-13 w-full text-base" disabled={Boolean(stop) || waits || (asks && !reason.trim())} onClick={() => void press()} data-testid="check-sign">{waits && <Loader2 className="size-4 animate-spin" aria-hidden />}{t(asks ? "signWithReason" : "signButton")}</Button>
        </div>
      )}
    </section>
  )
}

/** The accountant's sheet: the chart's accounts, both programs by debit and credit, and the difference. */
function CheckSheet({ work, check, mayWrite, maySign }: { work: OpeningCheckWork; check: OpeningCheck; mayWrite: boolean; maySign: boolean }) {
  const t = useTranslations("erpWork.opening.check.sheet")
  const words = useTranslations("erpWork.opening.check")
  const { rows, more, typed, others, saving } = work
  const sumOf = (of: (row: CheckRow) => string | null, side: "has" | "owes") => totalOf(rows.flatMap((row) => { const one = of(row) ?? "0"; return one.startsWith("-") === (side === "owes") ? [one.replace("-", "")] : [] }))
  const difference = totalOf(rows.map((row) => row.difference))
  const cell = "whitespace-nowrap px-3 py-1.5 text-right"
  const field = (row: OpeningCheckWork["rows"][number], side: "has" | "owes") => {
    const said = typed[row.account]
    return <Input value={said?.side === side ? said.text : ""} onChange={(event) => work.type(row, event.target.value, side)} onBlur={() => work.leave(row.account)} disabled={!mayWrite} inputMode="decimal" aria-label={`${row.account} ${t(side === "has" ? "debit" : "credit")}`} aria-invalid={row.wrong && said?.side === side} className={cn("ml-auto h-9 w-32 text-right tabular-nums", row.wrong && said?.side === side && "border-destructive")} data-testid={`sheet-${side}-${row.account}`} />
  }
  return (
    <>
      <section className={cn(BLOCK, "space-y-3")} data-testid="check-sheet">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60"><h2 className="text-xl font-bold leading-tight">{t("title")}</h2><p className="tabular-nums text-muted-foreground">{check.openingOn.split("-").reverse().join(".")} · AZN {saving !== "idle" && <span role="status" data-testid="check-saving">· {words(saving)}</span>}</p></div>
          {mayWrite && <LoadButton work={work} />}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[58rem] text-sm tabular-nums">
            <thead className="text-xs font-semibold text-muted-foreground">
              <tr><th rowSpan={2} className="px-3 py-2 text-left align-bottom">{t("account")}</th><th rowSpan={2} className="px-3 py-2 text-left align-bottom">{t("name")}</th><th colSpan={2} className="border-b px-3 py-2 text-right">{t("old")}</th><th colSpan={2} className="border-b px-3 py-2 text-right">{t("here")}</th><th rowSpan={2} className="px-3 py-2 text-right align-bottom">{t("difference")}</th></tr>
              <tr>{["debit", "credit", "debit", "credit"].map((one, index) => <th key={index} className="px-3 py-2 text-right">{t(one)}</th>)}</tr>
            </thead>
            <tbody>
              {!rows.length && <tr><td colSpan={7} className="border-t px-3 py-8 text-center text-muted-foreground">{words("empty")}</td></tr>}
              {rows.map((row) => (
                <tr key={row.account} className={cn("border-t", differs(row) && "bg-primary/8")} data-testid={`sheet-row-${row.account}`}>
                  <td className="whitespace-nowrap px-3 py-1.5 font-semibold">{row.account}</td><td className="min-w-52 px-3 py-1.5">{row.name}</td><td className={cell}>{field(row, "has")}</td><td className={cell}>{field(row, "owes")}</td>
                  <td className={cell}>{Number(row.entered) > 0 ? figure(row.entered) : ""}</td><td className={cell}>{Number(row.entered) < 0 ? figure(row.entered.slice(1)) : ""}</td><td className={cn(cell, "font-bold", GO)} data-testid={`sheet-difference-${row.account}`}>{isSum(row.difference) ? figure(row.difference) : ""}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && <tfoot><tr className="border-t-2 font-extrabold" data-testid="sheet-totals"><td className="px-3 py-3" colSpan={2}>{t("total")}</td><td className={cell}>{figure(sumOf((row) => row.old, "has"))}</td><td className={cell}>{figure(sumOf((row) => row.old, "owes"))}</td><td className={cell}>{figure(sumOf((row) => row.entered, "has"))}</td><td className={cell}>{figure(sumOf((row) => row.entered, "owes"))}</td><td className={cn(cell, GO)}>{isSum(difference) ? figure(difference) : ""}</td></tr></tfoot>}
          </table>
        </div>
        {mayWrite && more.length > 0 && <select value="" onChange={(event) => { if (event.target.value) work.add(event.target.value) }} aria-label={t("add")} className="h-10 max-w-full rounded-xl border border-input bg-card px-3 text-sm font-semibold" data-testid="sheet-add"><option value="">+ {t("add")}</option>{more.map((one) => <option key={one.account} value={one.account}>{one.account} {one.name}</option>)}</select>}
        {others.length > 0 && <div data-testid="sheet-others"><p className="text-sm font-semibold">{words("others", { count: others.length })}</p><ul className="mt-1 text-sm text-muted-foreground">{others.map((one) => <li key={one.account} className="tabular-nums">{one.account} {one.name} · {figure(one.balance)}</li>)}</ul></div>}
      </section>
      <Signing work={work} check={check} maySign={maySign} wide />
    </>
  )
}
