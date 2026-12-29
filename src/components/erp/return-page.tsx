"use client"

/**
 * One «Возврат товаров от покупателя», «Возврат товаров поставщику» or «Корректировка поступления» (ERP card 040; rules V-01–V-01b, V-04, V-04a, B-474,
 * B-475, E-09; the owner's pictures docs/mockups/erp-returns). The invoice says everything but how much came back or what the
 * price is now; the page tells what will change before it is written. «Cədvəl» is the program's form (return-sheet.tsx).
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, ChevronDown, FileText, Loader2, NotebookText, Pencil, Trash2, Undo2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { entriesAddress, EntriesInPlace } from "@/components/erp/document-entries"
import { Quantity } from "@/components/erp/document-steps"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { PrintCommand } from "@/components/erp/print-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { ReturnEffects } from "@/components/erp/return-effects"
import { ReturnSheet } from "@/components/erp/return-sheet"
import { useReturn, useReturnStart, type ReturnStart, type ReturnWork, type SeenReturn } from "@/components/erp/return-state"
import { ReturnInvoices } from "@/components/erp/returns"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useMayPay } from "@/components/erp/use-may-write"
import { shortNumber } from "@/components/erp/vat-month-parts"
import { Badge, Block, BLOCK, KIND_PICTURE, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES, incomingNumberOf, isReturnKind, paymentsOf, RETURNS_PAGE, type ReturnKind } from "@/lib/erp/documents"
import type { EqaimeOfDocument } from "@/lib/erp/eqaime-numbers-store"
import { daysLeft, RETURN_VAT_ACCOUNT } from "@/lib/erp/returns"
import type { ReturnSource } from "@/lib/erp/returns-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="return-back"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {children}</Link>
const Wait = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="return-failed">{text}</p> : null)
/** A sum inside a sentence keeps its «₼» beside it. */
const whole = (sum: string) => manat(sum).replace(/ /g, "\u00a0")
const Page = ({ children, testId = "return-page" }: { children: ReactNode; testId?: string }) => <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid={testId}>{children}</div>

export function ReturnPage() {
  const t = useTranslations("erpWork.returns")
  const params = useParams<{ kind: string; id: string }>()
  const query = useSearchParams()
  const kind = params?.kind ?? ""
  const id = params?.id && params.id !== "new" ? params.id : null
  const source = query?.get("source") ?? ""
  if (!isReturnKind(kind)) return <Page><Back href={RETURNS_PAGE}>{t("title")}</Back><Failed text={t("noKind")} /></Page>
  // A new one begins with its invoice.
  if (!id && !source) return <Page testId="return-choose"><Back href={RETURNS_PAGE}>{t("title")}</Back><ReturnInvoices kind={kind} organization="" /></Page>
  return <ReturnRead key={`${kind}|${id ?? source}`} kind={kind} id={id} sourceId={source} fresh={query?.get("posted") === "1"} />
}

function ReturnRead({ kind, id, sourceId, fresh }: { kind: ReturnKind; id: string | null; sourceId: string; fresh: boolean }) {
  const t = useTranslations("erpWork.returns")
  const [look, setLook] = useLook()
  const { data, failed, take } = useReturnStart(kind, id, sourceId)
  if (!data || !look) return <Page><Back href={RETURNS_PAGE}>{t("title")}</Back>{failed ? <Failed text={failed} /> : <Wait />}</Page>
  return <Opened key={data.saved?.updatedAt ?? "new"} kind={kind} start={data} look={look} setLook={setLook} fresh={fresh} take={take} />
}

function Opened({ kind, start, look, setLook, fresh, take }: { kind: ReturnKind; start: ReturnStart; look: "simple" | "sheet"; setLook: (look: "simple" | "sheet") => void; fresh: boolean; take: (card: SeenReturn) => void }) {
  const router = useRouter()
  const { saved } = start
  const work = useReturn({ kind, start, onSaved: (card) => { if (saved) take(card) } })
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(!saved || saved.state === "draft")
  const looks = <LookSwitch look={look} onChange={setLook} />
  const opened = (card: SeenReturn, posted: boolean) => router.replace(`${BOOK_PAGES[kind]}/${card.id}${posted ? "?posted=1" : ""}`)
  return (
    <>
      {look === "sheet" ? <ReturnSheet work={work} looks={looks} onWrite={async (how, then) => {
        const card = await work.write(how)
        if (!card) return
        if (then === "close") router.push(RETURNS_PAGE)
        else if (!saved) opened(card, false)
      }} /> : editing && work.mayWrite && !work.marked
        ? <ReturnPress work={work} looks={looks} onStop={work.posted ? () => setEditing(false) : null} onDone={(card, how) => { if (how === "write") router.push(RETURNS_PAGE); else if (!saved || saved.state === "draft") opened(card, true); else setEditing(false) }} />
        : <ReturnText work={work} looks={looks} fresh={fresh} onEdit={() => setEditing(true)} onSaved={take} />}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

/** «продажа № 36 от 12 ноября». */
export function useSourceName(source: ReturnSource) {
  const t = useTranslations("erpWork.returns")
  const { day } = useDays(source.now.slice(0, 10), true)
  const { number, date, kind } = source.document
  return { short: t(`of.${kind}Short`, { number: shortNumber(number) }), whole: t(`of.${kind}`, { number: shortNumber(number), day: day(date) }) }
}

function Head({ kind, title, text, looks, guide, struck = false }: { kind: ReturnKind; title: string; text: string; looks: ReactNode; guide?: ReactNode; struck?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Picture name={KIND_PICTURE[kind]} size="lg" />
      <div className="min-w-0 flex-1 basis-60"><h1 className={cn("break-words text-2xl font-extrabold leading-tight sm:text-3xl", struck && "text-muted-foreground line-through")} data-testid="return-title">{title}</h1><p className="break-words text-muted-foreground">{text}</p>{guide}</div>
      {looks}
    </div>
  )
}

// Being entered

function ReturnPress({ work, looks, onStop, onDone }: { work: ReturnWork; looks: ReactNode; onStop: (() => void) | null; onDone: (card: SeenReturn, how: "write" | "post") => void }) {
  const t = useTranslations("erpWork.returns")
  const guide = useScreenGuide("returns")
  const { kind, source, saved, goods, totals, busy, seesSums, posted } = work
  const name = useSourceName(source)
  const write = async (how: "write" | "post") => { const card = await work.write(how); if (card) onDone(card, how) }
  const page = useRef<HTMLDivElement>(null)
  // What is missing may stand far above the button that was pressed.
  useEffect(() => { if (work.problems.length) page.current?.querySelector('[data-testid^="problem-"]')?.scrollIntoView?.({ block: "center" }) }, [work.problems])
  return (
    <Page>
      <div ref={page} className="flex flex-col gap-4">
      <Back href={saved ? RETURNS_PAGE : `${BOOK_PAGES[source.document.kind]}/${source.document.id}`}>{saved ? t("title") : name.short}</Back>
      <section className={cn(BLOCK, "space-y-5")}>
        <div className="space-y-2.5"><Head kind={kind} title={t(`jobs.${kind}.name`)} text={`${source.counterpartyName} · ${name.whole}`} looks={looks} guide={<GuideButton guide={guide} />} /><When work={work} /></div>
        {guide.open && <GuidePanel guide={guide} />}
        <Failed text={work.failed} />
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="text-xl font-extrabold leading-tight">{t(`ask.${kind}`)}</h2>
            {goods ? <Button variant="outline" className="min-h-11" onClick={work.takeAll} data-testid="return-everything">{t(`everything.${kind as "customer_return" | "supplier_return"}`)}</Button> : <p className="text-sm text-muted-foreground">{t("oldStays")}</p>}
          </div>
          <ul className="divide-y border-y" data-testid="return-lines">{work.lines.map((one) => <li key={one.line.lineNo}>{goods ? <GoodsLine work={work} one={one} /> : <PriceLine work={work} one={one} />}</li>)}</ul>
          {work.has("lines") && <FieldProblem text={t("problems.lines")} testId="problem-lines" />}
          {seesSums && <p className="mt-4 flex items-baseline justify-end gap-2.5"><span className="text-muted-foreground">{t(goods ? "withVat" : "difference")}</span><b className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="return-total">{manat(totals.total)}</b></p>}
        </div>
      </section>
      {kind === "supplier_return" && !work.source.vatInCost && <VatAccount work={work} />}
      <ReturnEffects work={work} />
      <EqaimeFields work={work} />
      {/* On the phone the one button stays at hand, the others stand above it in the page. */}
      <div className="flex flex-wrap items-center justify-end gap-2.5 max-sm:contents">
        {onStop && <Button variant="ghost" className="min-h-12 max-sm:w-full" onClick={onStop} disabled={busy} data-testid="return-stop">{t("stop")}</Button>}
        {!posted && <Button variant="outline" className="min-h-12 bg-card max-sm:w-full" onClick={() => void write("write")} disabled={busy} data-testid="return-draft">{t("draft")}</Button>}
        <div className="max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:border-t max-sm:bg-card max-sm:p-3"><Button className="min-h-13 px-7 text-base max-sm:w-full" onClick={() => void write("post")} disabled={busy} data-testid="return-post">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t(`${goods ? "post" : "postPrice"}${seesSums && isSum(totals.total) ? "" : "Plain"}`, { sum: manat(totals.total) })}</Button></div>
      </div>
      </div>
    </Page>
  )
}

/** The day and the warehouse are the program's own until a person says otherwise. */
function When({ work }: { work: ReturnWork }) {
  const t = useTranslations("erpWork.returns")
  const { moment } = useDays(work.source.now.slice(0, 10))
  const { form, source, goods } = work
  const wrong = work.has("date") || work.has("warehouseId")
  const [asked, setAsked] = useState(false)
  if (!asked && !wrong) return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground" data-testid="return-when">{[moment(form.date), goods ? source.warehouses.find((one) => one.id === form.warehouseId)?.name : ""].filter(Boolean).join(" · ")}
      <button type="button" className={cn("min-h-8 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} onClick={() => setAsked(true)} data-testid="return-when-change">{t("change")}</button></p>
  )
  return (
    <div className="grid gap-4 @[34rem]:grid-cols-2" data-testid="return-when-fields">
      <div><Label htmlFor="return-date">{t("day")}</Label><Input id="return-date" type="datetime-local" step={1} value={form.date} onChange={(event) => { const next = event.target.value; if (next) work.change({ date: next.length === 16 ? `${next}:00` : next }) }} className="mt-1.5 h-11" data-testid="return-date" />
        {work.has("date") && <FieldProblem text={t("problems.date")} testId="problem-date" />}</div>
      {goods && <div><Label htmlFor="return-warehouse">{t("warehouse")}</Label><select id="return-warehouse" value={form.warehouseId ?? ""} onChange={(event) => work.change({ warehouseId: event.target.value || null })} className="mt-1.5 h-11 w-full rounded-lg border border-input bg-background px-3" data-testid="return-warehouse"><option value="">{t("chooseWarehouse")}</option>{source.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
        {work.has("warehouseId") && <FieldProblem text={t("problems.warehouseId")} testId="problem-warehouseId" />}</div>}
    </div>
  )
}

type Line = ReturnWork["lines"][number]
const LINE = "flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5"
function LineProblem({ work, one }: { work: ReturnWork; one: Line }) {
  const t = useTranslations("erpWork.returns.problems")
  // A figure that cannot be is said at once; the rest — when the document is written.
  const problem = work.problemOf(one.line.lineNo)?.problem ?? one.problem
  if (!problem) return null
  const left = work.problemOf(one.line.lineNo)?.left ?? one.line.quantity
  return <div className="basis-full text-right"><FieldProblem text={t(problem, { left: plainQuantity(left), unit: one.line.unit })} testId={`problem-line-${one.line.lineNo}`} /></div>
}
function GoodsLine({ work, one }: { work: ReturnWork; one: Line }) {
  const t = useTranslations("erpWork.returns")
  const { kind, seesSums } = work
  const { line } = one
  const most = work.mostOf(line), short = most !== line.quantity
  const gone = !/[1-9]/.test(line.quantity)
  const about = [
    gone ? t("allBack") : t(`had.${work.source.document.kind}${seesSums ? "" : "Plain"}`, { quantity: plainQuantity(line.quantity), unit: line.unit, price: figure(fromUnits(toUnits(line.price, SCALE.price), SCALE.money)) }),
    line.stock === null || gone ? "" : t("inStock", { quantity: plainQuantity(line.stock) }),
  ].filter(Boolean).join(" · ")
  const quiet = !isSum(one.typed)
  return (
    <div className={LINE} data-testid={`return-line-${line.lineNo}`}>
      <Badge name={line.itemName || "?"} />
      <span className={cn("min-w-0 flex-1 basis-52", quiet && "text-muted-foreground")}><b className="block break-words leading-snug">{line.itemName}</b><span className="block text-sm tabular-nums text-muted-foreground">{about}</span></span>
      {!gone && <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2 max-sm:w-full max-sm:justify-between">
        <span className="flex items-center gap-2"><Quantity value={one.typed} label={`${t("howMany")}: ${line.itemName}`} invalid={one.problem !== null} onChange={(value) => work.type(line.lineNo, value)} testId={`return-quantity-${line.lineNo}`} /><span className="min-w-8 text-sm text-muted-foreground">{line.unit}</span></span>
        <button type="button" onClick={() => work.type(line.lineNo, plainQuantity(most))} className={cn("min-h-10 min-w-20 whitespace-nowrap text-right rounded-lg px-1.5 text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid={`return-all-${line.lineNo}`}>{t(short ? "allThere" : kind === "customer_return" ? "allSold" : "allCame", { quantity: plainQuantity(most) })}</button>
        {seesSums && <b className={cn("min-w-28 whitespace-nowrap text-right text-lg tabular-nums max-sm:ml-auto", quiet && "font-semibold text-muted-foreground")}>{one.figures ? manat(one.figures.total) : "—"}</b>}
      </span>}
      <LineProblem work={work} one={one} />
    </div>
  )
}
function PriceLine({ work, one }: { work: ReturnWork; one: Line }) {
  const t = useTranslations("erpWork.returns")
  const { line } = one
  const gone = !/[1-9]/.test(line.quantity)
  const was = figure(fromUnits(toUnits(line.price, SCALE.price), SCALE.money))
  return (
    <div className={LINE} data-testid={`return-line-${line.lineNo}`}>
      <Badge name={line.itemName || "?"} />
      <span className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{line.itemName}</b><span className="block text-sm tabular-nums text-muted-foreground">{gone ? t("allBack") : `${plainQuantity(line.quantity)} ${line.unit}`}</span></span>
      {!gone && <span className="ml-auto flex flex-wrap items-end justify-end gap-x-4 gap-y-2 max-sm:w-full max-sm:justify-between">
        <span><span className="block text-sm text-muted-foreground">{t("was")}</span><b className="flex h-11 items-center text-lg tabular-nums">{was}</b></span>
        <span className="flex h-11 items-center text-xl text-orange-600" aria-hidden>→</span>
        <span><Label htmlFor={`return-price-${line.lineNo}`} className="block text-sm font-normal text-muted-foreground">{t("became")}</Label><Input id={`return-price-${line.lineNo}`} value={one.typed} inputMode="decimal" autoComplete="off" onFocus={(event) => event.currentTarget.select()} onChange={(event) => work.type(line.lineNo, event.target.value)} aria-invalid={one.problem !== null} className="h-11 w-32 text-right text-lg font-bold tabular-nums" data-testid={`return-price-${line.lineNo}`} /></span>
        <b className={cn("flex h-11 min-w-28 items-center justify-end whitespace-nowrap text-lg tabular-nums max-sm:ml-auto max-sm:h-auto", isSum(one.change) ? GO : "font-semibold text-muted-foreground")}>{one.figures ? manat(one.change) : "—"}</b>
      </span>}
      <LineProblem work={work} one={one} />
    </div>
  )
}

/** «Счёт НДС» (rule V-04a): nothing is chosen for the person, and without it the document is not posted. */
function VatAccount({ work }: { work: ReturnWork }) {
  const t = useTranslations("erpWork.returns.vatAccount")
  const { form, source, totals, seesSums } = work
  const [other, setOther] = useState(form.vatAccount !== null && form.vatAccount !== RETURN_VAT_ACCOUNT)
  const waits = form.vatAccount === null
  return (
    <section className={cn(BLOCK, waits && "border-2 border-primary")} data-testid="return-vat-account">
      <div className="flex flex-wrap items-center gap-4">
        <Picture name="tax" from="accounting" />
        <div className="min-w-0 flex-1 basis-64"><h2 className="text-xl font-extrabold leading-tight">{t("title")}</h2><p className="text-muted-foreground">{[seesSums && isSum(totals.vat) ? `${manat(totals.vat)}.` : "", waits ? t("without") : t("chosen", { account: form.vatAccount! })].filter(Boolean).join(" ")}</p></div>
        <div className="flex flex-wrap gap-2">
          <Pill on={form.vatAccount === RETURN_VAT_ACCOUNT} onPress={() => { setOther(false); work.change({ vatAccount: RETURN_VAT_ACCOUNT }) }} testId="vat-account-own">{t("own", { account: RETURN_VAT_ACCOUNT })}</Pill>
          <Pill on={other} onPress={() => { setOther(true); if (form.vatAccount === RETURN_VAT_ACCOUNT) work.change({ vatAccount: null }) }} testId="vat-account-other">{t("other")}</Pill>
        </div>
      </div>
      {other && <select value={form.vatAccount ?? ""} aria-label={t("which")} onChange={(event) => work.change({ vatAccount: event.target.value || null })} className="mt-4 h-11 w-full max-w-xl rounded-lg border border-input bg-background px-3" data-testid="vat-account-list"><option value="">{t("which")}</option>{source.vatAccounts.filter((one) => one.code !== RETURN_VAT_ACCOUNT).map((one) => <option key={one.code} value={one.code}>{one.code} {one.name}</option>)}</select>}
      {work.has("vatAccount") && <FieldProblem text={t("problem")} testId="problem-vatAccount" />}
    </section>
  )
}

// The e-qaimə of the document (rule E-09)

interface EqaimeForm { incomingNumber: string; incomingDate: string; confirmedOn: string }
function EqaimeInputs({ kind, form, wrong, onChange, disabled = false }: { kind: ReturnKind; form: EqaimeForm; wrong: boolean; onChange: (next: Partial<EqaimeForm>) => void; disabled?: boolean }) {
  const t = useTranslations("erpWork.returns.eqaime")
  return (
    <div className="grid gap-4 @[34rem]:grid-cols-3">
      <div><Label htmlFor="return-eqaime">{t("number")}</Label><Input id="return-eqaime" value={form.incomingNumber} placeholder="MT" autoComplete="off" disabled={disabled} aria-invalid={wrong} onChange={(event) => onChange({ incomingNumber: event.target.value })} className="mt-1.5 h-11" data-testid="return-eqaime" />{wrong && <FieldProblem text={t("wrong")} testId="problem-incomingNumber" />}</div>
      <div><Label htmlFor="return-eqaime-date">{t("day")}</Label><Input id="return-eqaime-date" type="date" value={form.incomingDate} disabled={disabled} onChange={(event) => onChange({ incomingDate: event.target.value })} className="mt-1.5 h-11" data-testid="return-eqaime-date" /></div>
      <div><Label htmlFor="return-confirmed">{t(kind === "customer_return" ? "confirmedByBuyer" : "confirmedBySupplier")}</Label><Input id="return-confirmed" type="date" value={form.confirmedOn} disabled={disabled} onChange={(event) => onChange({ confirmedOn: event.target.value })} className="mt-1.5 h-11" data-testid="return-confirmed" /></div>
    </div>
  )
}
function EqaimeHead({ kind, side }: { kind: ReturnKind; side?: ReactNode }) {
  const t = useTranslations("erpWork.returns.eqaime")
  return <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2"><Picture name="eqaime" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-xl font-extrabold leading-tight">{t(kind === "receipt_correction" ? "titlePrice" : "title")}</h2><p className="text-muted-foreground">{t("text")}</p></div>{side}</div>
}
const EqaimeFields = ({ work }: { work: ReturnWork }) => <Block testId="return-eqaime-block" className="@container"><EqaimeHead kind={work.kind} /><EqaimeInputs kind={work.kind} form={work.form} wrong={work.has("incomingNumber")} onChange={work.change} /></Block>

/** Of a posted document: the number and the day it was confirmed are written by themselves, nothing else of it moves. */
function EqaimeOfReturn({ work, onSaved }: { work: ReturnWork; onSaved: (card: SeenReturn) => void }) {
  const t = useTranslations("erpWork.returns.eqaime")
  const problemText = useErpProblem()
  const saved = work.saved!
  const kept: EqaimeForm = { incomingNumber: saved.incomingNumber, incomingDate: saved.incomingDate ?? "", confirmedOn: saved.confirmedOn ?? "" }
  const [form, setForm] = useState(kept)
  const [failed, setFailed] = useState("")
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)
  const left = daysLeft(saved.confirmBy, work.source.now)
  const changed = (["incomingNumber", "incomingDate", "confirmedOn"] as const).some((field) => form[field].trim() !== kept[field])
  const save = async () => {
    if (form.incomingNumber.trim() && incomingNumberOf(form.incomingNumber) === null) return setWrong(true)
    setBusy(true)
    setFailed("")
    try {
      const { eqaime } = await warehouseRequest<{ eqaime: EqaimeOfDocument }>(`/eqaime/numbers/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { incomingNumber: form.incomingNumber.trim(), incomingDate: form.incomingDate || null, confirmedOn: form.confirmedOn || null, updatedAt: saved.updatedAt } })
      onSaved({ ...saved, incomingNumber: eqaime.incomingNumber, incomingDate: eqaime.incomingDate, confirmedOn: eqaime.confirmedOn, updatedAt: eqaime.updatedAt })
    } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  return (
    <Block testId="return-eqaime-block" className="@container">
      <EqaimeHead kind={work.kind} side={saved.confirmedOn ? <Tag tone="good" testId="eqaime-confirmed">{t("confirmed")}</Tag> : left < 0 ? <Tag tone="bad" testId="eqaime-late">{t("late")}</Tag> : <Tag tone={left <= 7 ? "hot" : "plain"} testId="eqaime-left">{t("left", { count: left })}</Tag>} />
      <EqaimeInputs kind={work.kind} form={form} wrong={wrong} disabled={!work.mayWrite || busy} onChange={(next) => { setWrong(false); setForm((before) => ({ ...before, ...next })) }} />
      {failed && <div className="mt-3"><Failed text={failed} /></div>}
      {changed && <div className="mt-4 flex justify-end"><Button className="min-h-11 max-sm:w-full" onClick={() => void save()} disabled={busy} data-testid="return-eqaime-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button></div>}
    </Block>
  )
}

// As it is written

function ReturnText({ work, looks, fresh, onEdit, onSaved }: { work: ReturnWork; looks: ReactNode; fresh: boolean; onEdit: () => void; onSaved: (card: SeenReturn) => void }) {
  const t = useTranslations("erpWork.returns")
  const words = useTranslations("erpDocuments")
  const modules = useOrgModules()
  const { kind, goods, source, commands, busy, posted, marked, seesSums } = work
  const saved = work.saved!
  const name = useSourceName(source)
  const { day } = useDays(source.now.slice(0, 10), true)
  const [more, setMore] = useState(false)
  const quiet = commands.filter((one): one is "unpost" | "mark" | "unmark" => one === "unpost" || one === "mark" || one === "unmark")
  const books = posted && modules.has("accounting")
  return (
    <Page testId="return-text">
      <Back href={RETURNS_PAGE}>{t("title")}</Back>
      <section className={cn(BLOCK, "space-y-5")}>
        <Head kind={kind} struck={marked} title={t(`written.${goods ? "return" : "price"}${posted ? "Posted" : ""}`, { number: shortNumber(saved.number) })} text={[saved.counterpartyName, day(saved.date), name.whole].join(" · ")} looks={looks} />
        {fresh && posted && <p className="flex items-center gap-3 rounded-2xl bg-emerald-600/12 p-4 text-lg font-extrabold leading-snug" role="status" data-testid="return-done"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-5" aria-hidden /></span>{t(`done.${kind}`)}</p>}
        {marked && <p className="rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="return-marked">{words("markedHint")}</p>}
        <Failed text={work.failed} />
        {posted && seesSums && <MoneyBack work={work} />}
        <ul className="divide-y border-t" data-testid="return-goods">{saved.lines.filter((line) => goods || !line.before || line.before.price !== line.price).map((line) => (
          <li key={line.lineNo} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <Badge name={line.itemName || "?"} size="sm" />
            <span className="min-w-0 flex-1 basis-48"><b className="block break-words leading-snug">{line.itemName}</b><span className="block text-sm tabular-nums text-muted-foreground">{goods ? (seesSums ? t("each", { price: figure(fromUnits(toUnits(line.price, SCALE.price), SCALE.money)) }) : "") : t("priceChanged", { quantity: plainQuantity(line.quantity), unit: line.unit, was: figure(fromUnits(toUnits(line.before!.price, SCALE.price), SCALE.money)), now: figure(fromUnits(toUnits(line.price, SCALE.price), SCALE.money)) })}</span></span>
            <span className="ml-auto flex items-baseline gap-4">{goods && <b className="whitespace-nowrap text-lg tabular-nums">{plainQuantity(line.quantity)} {line.unit}</b>}{seesSums && <b className="min-w-28 whitespace-nowrap text-right text-lg tabular-nums">{manat(goods ? line.total : fromUnits(toUnits(line.total, SCALE.money) - toUnits(line.before!.total, SCALE.money), SCALE.money))}</b>}</span>
          </li>
        ))}</ul>
        {seesSums && <p className="flex items-baseline justify-end gap-2.5"><span className="text-muted-foreground">{t(goods ? "withVat" : "difference")}</span><b className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="return-total">{manat(saved.total)}</b></p>}
        {saved.comment && <p className="text-muted-foreground">{saved.comment}</p>}
      </section>
      {posted && <EqaimeOfReturn work={work} onSaved={onSaved} />}
      {books && <EntriesInPlace id={saved.id} version={saved.updatedAt} title={t("whatWritten")} side={<Tag tone="good">{words("states.posted")}</Tag>} />}
      <div className="flex flex-wrap items-center justify-end gap-2.5" data-testid="return-commands">
        {work.editable && <Button variant="outline" className="min-h-11 bg-card px-6 text-base" onClick={onEdit} disabled={busy} data-testid="return-edit"><Pencil className="size-4" aria-hidden /> {t("edit")}</Button>}
        {!marked && goods && <PrintCommand kind={kind} id={saved.id} tall />}
        <Button variant="outline" className="min-h-11 bg-card px-6 text-base" aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="return-more">{t("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>
      </div>
      {more && <div className="flex flex-wrap justify-end gap-2.5" data-testid="return-quiet">
        <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href={`${BOOK_PAGES[source.document.kind]}/${source.document.id}`} data-testid="return-source"><FileText className="size-4" aria-hidden /> {name.short}</Link></Button>
        {books && <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href={entriesAddress(saved.id)} data-testid="return-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
        {quiet.map((one) => <Button key={one} variant="outline" className="min-h-11 bg-card max-sm:w-full" disabled={busy} onClick={() => void work.pressState(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
      </div>}
    </Page>
  )
}

/** What was paid of the invoice already has to come back: ours to the buyer, the supplier's to us (rules V-01a, V-04, D-19, D-19a). */
function MoneyBack({ work }: { work: ReturnWork }) {
  const t = useTranslations("erpWork.returns.money")
  const mayPay = useMayPay()
  const { kind, source } = work
  const { id, paid, left, totals } = work.saved!
  if (!isSum(paid)) return null
  if (!isSum(left)) return <p className="flex items-center gap-3 rounded-2xl bg-emerald-600/12 p-4 font-bold" data-testid="money-back-done"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-4" aria-hidden /></span>{t(`${kind}.done`)}</p>
  // The VAT that goes with this part of the money leaves the budget on the day it is given back.
  const vat = fromUnits((toUnits(totals.vat, SCALE.money) * toUnits(left, SCALE.money)) / (toUnits(totals.total, SCALE.money) || 1n), SCALE.money)
  const ways = kind === "receipt_correction" || !mayPay ? [] : paymentsOf(kind, id)
  const text = kind === "customer_return" && source.split && isSum(vat) ? t("customer_return.textVat", { vat: whole(vat) }) : t(`${kind}.text`)
  return (
    <div className={cn("flex flex-wrap items-center gap-4 rounded-2xl p-4", kind === "receipt_correction" ? "bg-muted/60" : "border-2 border-primary bg-primary/8")} data-testid="money-back">
      <Picture name={kind === "receipt_correction" ? "term" : "refund"} from="accounting" />
      <div className="min-w-0 flex-1 basis-64"><h2 className="text-xl font-extrabold leading-tight">{t(`${kind}.title`, { sum: whole(left) })}</h2><p className="text-muted-foreground">{text}</p></div>
      {ways.length > 0 && <div className="flex flex-wrap gap-2.5 max-sm:w-full">{ways.map((one, index) => <Button key={one.kind} asChild variant={index ? "outline" : "default"} className={cn("min-h-12 px-6 text-base max-sm:w-full", index > 0 && "bg-card")}><Link href={left === totals.total ? one.href : `${one.href}&rest=${left}`} data-testid={`money-${one.kind}`}>{t(index ? "cash" : `${kind as "customer_return" | "supplier_return"}.press`, { sum: manat(left) })}</Link></Button>)}</div>}
    </div>
  )
}
