"use client"

/**
 * «Borcun düzəlişi» (ERP card 036; rules R-05, R-06, R-06a; the owner's pictures docs/mockups/erp-crm-invoices): debts and advances of one counterparty close
 * one another, and no money moves. The simple look presses what is taken on the left and what it closes on the right, and the
 * two sums follow each other; «Таблица» is the program's form with its two tabs.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, ChevronDown, Loader2, NotebookText, Plus, Printer, Save, Trash2, Undo2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { useLeaveGuard, LeaveGuardDialog } from "@/components/contracts/use-leave-guard"
import { ADJUSTMENTS_PAGE, keyOf, standingOf, useAdjustment, useAdjustmentStart, type AdjustmentStart, type AdjustmentWork } from "@/components/erp/adjustment-state"
import { entriesAddress } from "@/components/erp/document-entries"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { ChartChoice, figure, GO, manat, useGlance } from "@/components/erp/payment-parts"
import { PartyPick } from "@/components/erp/party-pick"
import { isSum } from "@/components/erp/payment-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { SettingsPage } from "@/components/erp/settings-page"
import { Badge, Block, BLOCK, LookSwitch, Picture, Pill, Tag, Tile, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ADJUSTMENT_FORMS, isAdjustment, partOf, type Adjustment, type AdjustmentPart } from "@/lib/erp/adjustments"
import type { AdjustmentCard, AdjustmentHead } from "@/lib/erp/adjustments-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import type { OpenRow } from "@/lib/erp/payments-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

const minus = (a: string, b: string) => fromUnits(toUnits(a, SCALE.money) - toUnits(b, SCALE.money), SCALE.money)
const JOBS = [{ key: "advance", picture: "refund", operations: ["customer_advances", "supplier_advances"] }, { key: "debts", picture: "swap", operations: ["debts"] }, { key: "writeoff", picture: "fee", operations: ["writeoff"] }] as const satisfies readonly { key: string; picture: string; operations: readonly Adjustment[] }[]
const PICTURE_OF = (operation: Adjustment) => JOBS.find((job) => (job.operations as readonly Adjustment[]).includes(operation))!.picture
export const actAddress = (id: string) => `/api/v1/accounting/adjustments/${encodeURIComponent(id)}/act/export`
const SELECT = "mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {children}</Link>
const Wait = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="adjustment-failed">{text}</p> : null)

export function AdjustmentsPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const [organization] = useLegalEntityFilter()
  const t = useTranslations("erpWork.adjustment")
  const words = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const guide = useScreenGuide("adjustments")
  const { moment } = useDays()
  const [data, setData] = useState<{ documents: AdjustmentHead[]; more: boolean; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [shown, setShown] = useState(20)
  useEffect(() => {
    let live = true
    erpRequest<{ documents: AdjustmentHead[]; more: boolean; mayWrite: boolean }>(`/adjustments${organization ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(organization)}` : ""}`).then((next) => { if (live) setData(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="adjustments-page">
      <Back href="/accounting/contracts">{t("backToDebts")}</Back>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="swap" from="accounting" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1><p className="max-w-3xl text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>
        {filter}
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      {!data ? !failed && <Wait /> : <>
        {data.mayWrite && <Block title={t("whatDo")}><div className="grid gap-2.5 @[44rem]:grid-cols-3" data-testid="adjustment-jobs">{JOBS.map((job) => <Tile key={job.key} picture={job.picture} from="accounting" name={t(`jobs.${job.key}.name`)} text={t(`jobs.${job.key}.text`)} href={`${ADJUSTMENTS_PAGE}/new?operation=${job.operations[0]}`} testId={`job-${job.key}`} />)}</div></Block>}
        <Block title={t("done")} testId="adjustments-list">
          {!data.documents.length ? <p className="text-muted-foreground" data-testid="adjustments-empty">{t("nothing")}</p> : (
            <ul className="grid gap-1">{data.documents.slice(0, shown).map((one) => (
              <li key={one.id}><Link href={`${ADJUSTMENTS_PAGE}/${one.id}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl p-2 hover:bg-muted/60" data-testid={`adjustment-${one.id}`}>
                <Picture name={PICTURE_OF(one.operation)} from="accounting" size="sm" />
                <span className="min-w-0 flex-1 basis-52"><b className={cn("block break-words leading-snug", one.state === "marked" && "text-muted-foreground line-through")}>{one.counterpartyName ? `${t(`kinds.${one.operation}`)}: ${one.counterpartyName}` : t(`kinds.${one.operation}`)}</b><span className="text-sm text-muted-foreground">{moment(one.date)} · {one.number}</span></span>
                {one.state !== "posted" && <Tag tone={one.state === "marked" ? "bad" : "plain"}>{words(`states.${one.state}`)}</Tag>}
                <b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(one.amount)}</b>
              </Link></li>
            ))}</ul>
          )}
          {data.documents.length > shown && <Button variant="ghost" className={cn("mt-2 min-h-11", GO)} onClick={() => setShown((before) => before + 50)}>{t("more")}</Button>}
        </Block>
      </>}
    </div>
  )
}

export function AdjustmentPage() {
  const t = useTranslations("erpWork.adjustment")
  const params = useParams<{ id: string }>()
  const query = useSearchParams()
  const [look, setLook] = useLook()
  const id = params?.id && params.id !== "new" ? params.id : null
  const operation = query?.get("operation") ?? ""
  const asked = { operation: isAdjustment(operation) ? operation : ("customer_advances" as const), counterpartyId: query?.get("counterparty") ?? "", counterpartyName: query?.get("name") ?? "" }
  const { data, failed, take } = useAdjustmentStart(id)
  if (!data || !look) return <div className="flex-1 space-y-4 p-4 md:p-6"><Back href={ADJUSTMENTS_PAGE}>{t("title")}</Back>{failed ? <Failed text={failed} /> : <Wait />}</div>
  // The other tile of the same form is another document of the same page.
  return <AdjustmentOpened key={`${id ?? "new"}|${data.saved?.updatedAt ?? ""}`} start={data.start} saved={data.saved} mayWrite={data.mayWrite} asked={asked} look={look} setLook={setLook} fresh={query?.get("posted") === "1"} take={take} />
}

function AdjustmentOpened({ start, saved, mayWrite, asked, look, setLook, fresh, take }: {
  start: AdjustmentStart; saved: AdjustmentCard | null; mayWrite: boolean; asked: { operation: Adjustment; counterpartyId: string; counterpartyName: string }; look: "simple" | "sheet"; setLook: (look: "simple" | "sheet") => void; fresh: boolean; take: (saved: AdjustmentCard) => void
}) {
  const t = useTranslations("erpWork.adjustment")
  const router = useRouter()
  const work = useAdjustment({ start, saved, asked, mayWrite, onSaved: (card) => { if (saved) take(card) } })
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(!saved || saved.state === "draft")
  const looks = <LookSwitch look={look} onChange={setLook} />
  const done = (card: AdjustmentCard) => { if (card.state === "posted") router.replace(`${ADJUSTMENTS_PAGE}/${card.id}?posted=1`); else router.push(ADJUSTMENTS_PAGE) }
  return (
    <>
      {look === "sheet" ? <AdjustmentSheet work={work} looks={looks} onWrite={async (how, then) => {
        const card = await work.write(how)
        if (!card) return
        if (then === "close") router.push(ADJUSTMENTS_PAGE)
        else if (!saved) router.replace(`${ADJUSTMENTS_PAGE}/${card.id}`)
      }} /> : (
        <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="adjustment-page">
          <Back href={ADJUSTMENTS_PAGE}>{t("title")}</Back>
          {saved && (!editing || !mayWrite) ? <AdjustmentText work={work} looks={looks} fresh={fresh} onEdit={() => setEditing(true)} /> : <AdjustmentPress work={work} looks={looks} onDone={done} />}
        </div>
      )}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

const CARD = "flex min-h-[4.25rem] w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
function Column({ work, part }: { work: AdjustmentWork; part: AdjustmentPart }) {
  const t = useTranslations("erpWork.adjustment")
  const { form, open, start } = work
  const today = start.now.slice(0, 10)
  const glance = useGlance(today)
  const { day } = useDays(today, true)
  const [all, setAll] = useState(false)
  const rows = open?.[part] ?? []
  const lineOf = (row: OpenRow) => work.lines.find((line) => line.part === part && keyOf(line) === keyOf(standingOf(row)))
  const shown = all ? rows : rows.slice(0, 6)
  return (
    <div className="min-w-0" data-testid={`column-${part}`}>
      <h3 className="mb-2.5 text-lg font-bold leading-tight">{t(`columns.${form.operation}.${part}` as never)}</h3>
      {!rows.length && <p className="rounded-2xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid={`none-${part}`}>{t(`none.${form.operation}.${part}` as never)}</p>}
      <ul className="grid gap-2.5">{shown.map((row) => {
        const line = lineOf(row), on = Boolean(line), due = part === "closed" || form.operation === "debts" ? row.document.dueDate : null
        return (
          <li key={row.documentId + row.contractId}><button type="button" aria-pressed={on} onClick={() => work.press(part, row)} data-testid={`${part}-${row.documentId}`} className={cn(CARD, on ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-border")}>
            <span className={cn("grid size-6 shrink-0 place-items-center rounded-md border-2", on ? "border-primary bg-primary text-white" : "border-muted-foreground/40 bg-card")} aria-hidden>{on && <Check className="size-4" />}</span>
            <span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{glance(row.document)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[row.contractName, line && line.amount !== row.left ? t("ofLeft", { sum: figure(row.left).replace(/ /g, "\u00a0") }) : ""].filter(Boolean).join(" · ")}</span></span>
            {due && due < today && <Tag tone="hot">{t("late", { day: day(due) })}</Tag>}
            <b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{figure(line?.amount ?? row.left)}</b>
          </button></li>
        )
      })}</ul>
      {rows.length > shown.length && <Button variant="ghost" className={cn("mt-2 min-h-11", GO)} onClick={() => setAll(true)} data-testid={`all-${part}`}>{t("all", { count: rows.length })}</Button>}
      {rows.length > 0 && <p className="mt-3 flex items-baseline justify-between gap-3 border-t pt-3"><span className="text-muted-foreground">{t(part === "taken" ? "weTake" : form.operation === "writeoff" ? "weWriteOff" : "weClose")}</span><b className="text-xl font-extrabold tabular-nums" data-testid={`sum-${part}`}>{manat(work.sums[part])}</b></p>}
    </div>
  )
}
function AdjustmentPress({ work, looks, onDone }: { work: AdjustmentWork; looks: ReactNode; onDone: (card: AdjustmentCard) => void }) {
  const t = useTranslations("erpWork.adjustment")
  const guide = useScreenGuide("adjustments")
  const { form, start, saved, open, sums, amount, busy, posted } = work
  const job = JOBS.find((one) => (one.operations as readonly Adjustment[]).includes(form.operation))!
  const two = ADJUSTMENT_FORMS[form.operation].taken !== null
  const equal = !two || (isSum(sums.taken) && sums.taken === sums.closed)
  const write = async (how: "write" | "post") => { const card = await work.write(how); if (card) onDone(card) }
  const different = work.problem("lines")
  return (
    <>
      <section className={BLOCK} data-testid="adjustment-what">
        <div className="mb-4 flex flex-wrap items-center gap-3.5"><Picture name="swap" from="accounting" size="lg" /><div className="min-w-0 flex-1 basis-52"><h1 className="text-2xl font-extrabold leading-tight" data-testid="adjustment-title">{t("title")}{saved ? ` ${saved.number}` : ""}</h1><p className="text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>{looks}</div>
        {guide.open && <div className="mb-4"><GuidePanel guide={guide} /></div>}
        <Failed text={work.failed} />
        <div className="grid gap-2.5 @[44rem]:grid-cols-3">{JOBS.map((one) => <Tile key={one.key} picture={one.picture} from="accounting" name={t(`jobs.${one.key}.name`)} text={t(`jobs.${one.key}.text`)} on={one.key === job.key} onPress={() => { if (one.key !== job.key) work.restart({ operation: one.operations[0], costAccount: null, ...(one.key === "advance" || job.key === "advance" && form.operation === "supplier_advances" ? { counterpartyId: null, counterpartyName: "" } : {}) }) }} testId={`job-${one.key}`} />)}</div>
        {job.key === "advance" && <div className="mt-4 flex flex-wrap gap-2" data-testid="advance-side">{job.operations.map((one) => <Pill key={one} on={form.operation === one} onPress={() => { if (one !== form.operation) work.restart({ operation: one, counterpartyId: null, counterpartyName: "" }) }} testId={`operation-${one}`}>{t(`whose.${one}`)}</Pill>)}</div>}
        {start.legalEntities.length > 1 && <div className="mt-4"><h3 className="mb-2 font-bold">{t("ofWhom")}</h3><div className="flex flex-wrap gap-2">{start.legalEntities.map((one) => <Pill key={one.id} on={form.legalEntityId === one.id} onPress={() => work.restart({ legalEntityId: one.id })} testId={`entity-${one.id}`}>{one.name}</Pill>)}</div>{work.has("legalEntityId") && <FieldProblem text={t("problems.legalEntityId")} testId="problem-legalEntityId" />}</div>}
      </section>
      <section className={cn(BLOCK, "@container max-sm:flex max-sm:flex-col")}>
        {!form.counterpartyId ? <PartyPick side={form.operation === "supplier_advances" ? "supplier" : "customer"} organization={form.legalEntityId} problem={work.has("counterpartyId") ? t("problems.counterpartyId") : ""} onPick={(one) => work.restart({ counterpartyId: one.id, counterpartyName: one.name })} /> : (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-3" data-testid="party-chosen"><Badge name={form.counterpartyName} round /><div className="min-w-0 flex-1 basis-40"><h2 className="break-words text-xl font-extrabold leading-tight">{form.counterpartyName}</h2><span className="text-sm text-muted-foreground">{t("onDay", { day: documentDateText(form.date).slice(0, 10) })}</span></div><Button variant="outline" className="min-h-10" onClick={() => work.restart({ counterpartyId: null, counterpartyName: "" })} data-testid="party-change">{t("anotherParty")}</Button></div>
            {!open ? <Wait /> : two ? (
              <div className="grid items-start gap-5 @[52rem]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                <Column work={work} part="taken" />
                <div className={cn("grid place-items-center self-center rounded-2xl px-4 py-2 text-center", equal ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")} data-testid="equal" data-equal={equal}><b className="text-4xl leading-none">{equal ? "=" : "≠"}</b><span className="mt-1 text-sm">{t(equal ? "agrees" : "choose")}</span></div>
                <Column work={work} part="closed" />
              </div>
            ) : <Column work={work} part="closed" />}
            {form.operation === "writeoff" && open && (
              <div className="mt-7" data-testid="writeoff-account"><h2 className="mb-1 text-xl font-extrabold leading-snug">{t("whichCost")}</h2><p className="mb-3 text-muted-foreground">{t("whichCostText")}</p>
                <div className="max-w-xl"><ChartChoice work={work} value={form.costAccount} first={["731.09", "731.10", "721.05"]} onPick={(costAccount) => work.change({ costAccount })} label={t("whichCost")} invalid={work.has("costAccount")} testId="cost-account" /></div>
                {work.has("costAccount") && <FieldProblem text={t("problems.costAccount")} testId="problem-costAccount" />}
                <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-3 text-sm leading-snug" data-testid="writeoff-vat">{t("vatStays")}</p></div>
            )}
            {different && <FieldProblem text={different.problem === "different" ? t("problems.different", { taken: figure(different.taken), closed: figure(different.closed), difference: figure(different.difference) }) : t("problems.lines")} testId="problem-lines" />}
            {/* On the phone the one button stays at hand, and the two others stand above it in the page. */}
            <div className="mt-6 flex flex-wrap items-center gap-2.5 max-sm:contents">
              <div className="max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:order-2 max-sm:-mx-4 max-sm:-mb-4 max-sm:mt-3 max-sm:rounded-b-2xl max-sm:border-t max-sm:bg-card max-sm:p-3">
                <Button className="min-h-12 px-7 text-base max-sm:w-full" onClick={() => void write("post")} disabled={busy} data-testid="adjustment-post">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {form.operation === "writeoff" && !form.lines.length ? t("jobs.writeoff.name") : t(form.operation === "writeoff" ? "writeOff" : "close", { sum: manat(equal ? amount : "0.00") })}</Button>
              </div>
              <div className="flex flex-wrap gap-2.5 max-sm:order-1 max-sm:mt-5">
                {two && <Button variant="outline" className="min-h-12 max-sm:flex-1" onClick={work.fill} disabled={busy || !open} data-testid="adjustment-fill">{t("fill")}</Button>}
                {!posted && <Button variant="outline" className="min-h-12 max-sm:flex-1" onClick={() => void write("write")} disabled={busy} data-testid="adjustment-draft">{t("draft")}</Button>}
              </div>
            </div>
          </>
        )}
      </section>
    </>
  )
}

function AdjustmentText({ work, looks, fresh, onEdit }: { work: AdjustmentWork; looks: ReactNode; fresh: boolean; onEdit: () => void }) {
  const t = useTranslations("erpWork.adjustment")
  const words = useTranslations("erpDocuments")
  const { saved, commands, busy, posted, marked } = work
  const glance = useGlance(work.start.now.slice(0, 10))
  const { moment } = useDays()
  const [more, setMore] = useState(false)
  if (!saved) return null
  const quiet = commands.filter((one): one is "unpost" | "mark" | "unmark" => one === "unpost" || one === "mark" || one === "unmark")
  const table = (part: AdjustmentPart) => {
    const lines = partOf(saved.lines, part)
    return lines.length > 0 && (
      <div data-testid={`text-${part}`}><h3 className="mb-1.5 font-bold">{t(`columns.${saved.operation}.${part}` as never)}</h3><ul className="divide-y border-t">{lines.map((line) => <li key={keyOf(line)} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5"><span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{line.document ? glance(line.document) : "—"}</b><span className="text-sm text-muted-foreground">{line.contractName}</span></span><b className="whitespace-nowrap tabular-nums">{figure(line.amount)}</b></li>)}</ul></div>
    )
  }
  return (
    <section className={BLOCK} data-testid="adjustment-text">
      {fresh && posted && <p className="mb-4 flex items-center gap-3 rounded-2xl bg-emerald-600/12 p-4 text-lg font-extrabold" role="status" data-testid="adjustment-done"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-5" aria-hidden /></span>{t("isDone")}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-2"><Picture name={PICTURE_OF(saved.operation)} from="accounting" /><div className="min-w-0 flex-1 basis-52"><h1 className={cn("break-words text-2xl font-extrabold leading-tight", marked && "text-muted-foreground line-through")}>{t(`kinds.${saved.operation}`)}: {saved.counterpartyName}</h1><p className="text-muted-foreground">{saved.number} · {moment(saved.date)}</p></div><Tag tone={posted ? "good" : marked ? "bad" : "plain"} testId="adjustment-state">{words(`states.${saved.state}`)}</Tag>{looks}</div>
      <Failed text={work.failed} />
      <p className="mb-4 text-4xl font-extrabold leading-tight tabular-nums" data-testid="adjustment-amount">{manat(saved.amount)}</p>
      <div className="grid gap-5 @[44rem]:grid-cols-2">{table("taken")}{table("closed")}</div>
      {saved.costAccount && <p className="mt-4">{t("onAccount", { account: `${saved.costAccount} ${saved.costAccountName}`.trim() })}</p>}
      {saved.comment && <p className="mt-2 text-muted-foreground">{saved.comment}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        {posted && <Button asChild className="min-h-11"><Link href={entriesAddress(saved.id)} data-testid="adjustment-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
        {saved.operation !== "writeoff" && <Button asChild variant="outline" className="min-h-11"><a href={actAddress(saved.id)} target="_blank" rel="noreferrer" data-testid="adjustment-act"><Printer className="size-4" aria-hidden /> {t("act")}</a></Button>}
        {work.editable && <Button variant="outline" className="min-h-11" onClick={onEdit} data-testid="adjustment-edit">{t("edit")}</Button>}
        {quiet.length > 0 && <Button variant="ghost" className="min-h-11" aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="adjustment-more">{t("moreActions")} <ChevronDown className="size-4" aria-hidden /></Button>}
        {more && quiet.map((one) => <Button key={one} variant="outline" className="min-h-11" disabled={busy} onClick={() => void work.pressState(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
      </div>
    </section>
  )
}

/** The program's form: the head, the two tabs as tables, the three totals (rule R-06). */
function AdjustmentSheet({ work, looks, onWrite }: { work: AdjustmentWork; looks: ReactNode; onWrite: (how: "write" | "post", then: "stay" | "close") => void }) {
  const t = useTranslations("erpWork.adjustment")
  const s = useTranslations("erpWork.adjustment.sheet")
  const words = useTranslations("erpDocuments")
  const { form, start, saved, open, commands, busy, editable, posted, marked, sums, has, problem } = work
  const glance = useGlance(start.now.slice(0, 10))
  const can = (one: (typeof commands)[number]) => commands.includes(one)
  const parts: AdjustmentPart[] = ADJUSTMENT_FORMS[form.operation].taken ? ["taken", "closed"] : ["closed"]
  const field = (name: string, id: string, content: ReactNode) => <div><Label htmlFor={id}>{name}</Label>{content}</div>
  const accountOf = (part: AdjustmentPart) => {
    const at = part === "taken" ? ADJUSTMENT_FORMS[form.operation].taken : ADJUSTMENT_FORMS[form.operation].closed
    return (at && open?.accounts[at.side === "supplier" ? (at.debtKind === "debt" ? "supplier" : "advanceOut") : at.debtKind === "debt" ? "customer" : "advanceIn"]) || ""
  }
  const different = problem("lines")
  // «Debitor borcu», «Kreditor borcu», «Nəticə»: what is owed to us, what we owe, and the difference.
  const [debtor, creditor] = form.operation === "supplier_advances" ? [sums.taken, sums.closed] : [sums.closed, sums.taken]
  return (
    <SettingsPage back={{ href: ADJUSTMENTS_PAGE, label: t("title") }} title={<span className={cn(marked && "text-muted-foreground line-through")} data-testid="adjustment-title">{saved ? `${words("kinds.debt_adjustment")} ${words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}` : s("creating")}</span>} actions={(
      <div className="flex flex-wrap gap-2" data-testid="adjustment-commands">
        {can("post") && <Button disabled={busy} onClick={() => onWrite("post", "close")} data-testid="command-postAndClose"><Check className="size-4" aria-hidden /> {words("commands.postAndClose")}</Button>}
        {can("write") && <Button variant="outline" disabled={busy} onClick={() => onWrite("write", "stay")} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
        {can("post") && <Button variant="outline" disabled={busy} onClick={() => onWrite("post", "stay")} data-testid="command-post"><Check className="size-4" aria-hidden /> {words("commands.post")}</Button>}
        {(["unpost", "mark", "unmark"] as const).filter(can).map((one) => <Button key={one} variant="outline" disabled={busy} onClick={() => void work.pressState(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
        {saved && posted && <Button asChild variant="outline"><Link href={entriesAddress(saved.id)} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
        {saved && form.operation !== "writeoff" && <Button asChild variant="outline"><a href={actAddress(saved.id)} target="_blank" rel="noreferrer" data-testid="command-act"><Printer className="size-4" aria-hidden /> {t("act")}</a></Button>}
      </div>
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">{saved ? <Tag tone={posted ? "good" : "plain"}>{words(`states.${saved.state}`)}</Tag> : <span />}{looks}</div>
      <Failed text={work.failed} />
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-3" data-testid="adjustment-sheet">
        {field(s("operation"), "adj-operation", <select id="adj-operation" value={form.operation} disabled={!editable} onChange={(event) => work.restart({ operation: event.target.value as Adjustment, costAccount: null })} className={SELECT} data-testid="sheet-operation">{(Object.keys(ADJUSTMENT_FORMS) as Adjustment[]).map((one) => <option key={one} value={one}>{s(`operations.${one}`)}</option>)}</select>)}
        {field(s("date"), "adj-date", <Input id="adj-date" type="datetime-local" step={1} value={form.date} disabled={!editable} onChange={(event) => { const next = event.target.value; if (next) work.change({ date: next.length === 16 ? `${next}:00` : next.slice(0, 19) }) }} className="mt-1.5 tabular-nums" data-testid="sheet-date" />)}
        {field(s("organization"), "adj-organization", <><select id="adj-organization" value={form.legalEntityId} disabled={!editable} onChange={(event) => work.restart({ legalEntityId: event.target.value })} className={cn(SELECT, has("legalEntityId") && PROBLEM_FIELD)} data-testid="sheet-organization"><option value="" />{start.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{has("legalEntityId") && <FieldProblem text={t("problems.legalEntityId")} testId="problem-legalEntityId" />}</>)}
        {field(s(form.operation === "supplier_advances" ? "supplier" : form.operation === "customer_advances" ? "creditor" : "debtor"), "document-counterparty", <><CounterpartyPicker form={{ counterpartyName: form.counterpartyName }} disabled={!editable} invalid={has("counterpartyId")} onPick={(one) => work.restart({ counterpartyId: one.id, counterpartyName: one.name })} />{has("counterpartyId") && <FieldProblem text={t("problems.counterpartyId")} testId="problem-counterpartyId" />}</>)}
        {form.operation === "writeoff" && field(s("costAccount"), "adj-cost", <div className="mt-1.5"><ChartChoice small work={work} value={form.costAccount} onPick={(costAccount) => work.change({ costAccount })} label={s("costAccount")} invalid={has("costAccount")} testId="sheet-costAccount" />{has("costAccount") && <FieldProblem text={t("problems.costAccount")} testId="problem-costAccount" />}</div>)}
        {field(s("comment"), "adj-comment", <Input id="adj-comment" value={form.comment} disabled={!editable} maxLength={1000} onChange={(event) => work.change({ comment: event.target.value })} className="mt-1.5" autoComplete="off" data-testid="sheet-comment" />)}
      </section>
      {different && <FieldProblem text={different.problem === "different" ? t("problems.different", { taken: figure(different.taken), closed: figure(different.closed), difference: figure(different.difference) }) : t("problems.lines")} testId="problem-lines" />}
      {parts.map((part) => {
        const rows = open?.[part] ?? []
        const lines = form.lines.map((line, index) => ({ line, index })).filter((one) => one.line.part === part)
        const free = rows.filter((row) => !lines.some(({ line }) => keyOf(line) === keyOf(standingOf(row))))
        const put = (next: typeof form.lines) => work.change({ lines: next })
        const nameOf = (line: (typeof form.lines)[number]) => rows.find((row) => keyOf(standingOf(row)) === keyOf(line)) ?? null
        const own = (line: (typeof form.lines)[number]) => saved?.lines.find((one) => one.part === part && keyOf(one) === keyOf(line)) ?? null
        return (
          <section key={part} className="rounded-xl border bg-card" data-testid={`sheet-${part}`}>
            <div className="flex flex-wrap items-center gap-2 border-b p-3"><h2 className="mr-auto font-semibold">{t(`columns.${form.operation}.${part}` as never)}</h2>
              {editable && <Button variant="outline" size="sm" disabled={!open} onClick={work.fill} data-testid={`fill-${part}`}>{s("fill")}</Button>}
              {editable && free.length > 0 && <label className="flex items-center gap-1.5 text-sm"><Plus className="size-4" aria-hidden /><select value="" aria-label={s("add")} onChange={(event) => { const row = free.find((one) => keyOf(standingOf(one)) === event.target.value); if (row) put([...form.lines, { part, contractId: row.contractId, settlementDocumentId: row.documentId, amount: figure(row.left) }]) }} className="h-8 max-w-56 rounded-lg border border-input bg-background px-2" data-testid={`add-${part}`}><option value="">{s("add")}</option>{free.map((row) => <option key={keyOf(standingOf(row))} value={keyOf(standingOf(row))}>{glance(row.document)} · {figure(row.left)}</option>)}</select></label>}</div>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground"><th className="px-3 py-2">№</th><th className="px-3 py-2">{s("contract")}</th><th className="px-3 py-2">{s("settlement")}</th><th className="px-3 py-2 text-right">{s("amount")}</th><th className="px-3 py-2">{s("account")}</th><th aria-label={s("remove")} /></tr></thead>
              <tbody>{!lines.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">{s("noLines")}</td></tr>}
                {lines.map(({ line, index }, no) => { const row = nameOf(line), stood = own(line); return (
                  <tr key={index} className="border-b last:border-0"><td className="px-3 py-1.5 tabular-nums">{no + 1}</td><td className="px-3 py-1.5">{row?.contractName ?? stood?.contractName ?? ""}</td><td className="px-3 py-1.5">{row ? glance(row.document) : stood?.document ? glance(stood.document) : "—"}</td>
                    <td className="px-3 py-1.5"><Input value={line.amount} inputMode="decimal" disabled={!editable} aria-label={s("amount")} onChange={(event) => put(form.lines.map((one, at) => (at === index ? { ...one, amount: event.target.value } : one)))} className="ml-auto h-8 w-32 text-right tabular-nums" data-testid={`amount-${part}-${no}`} /></td>
                    <td className="px-3 py-1.5 tabular-nums">{accountOf(part)}</td><td className="px-2 text-right">{editable && <Button variant="ghost" size="sm" onClick={() => put(form.lines.filter((_, at) => at !== index))} data-testid={`remove-${part}-${no}`}>{s("remove")}</Button>}</td></tr>
                ) })}</tbody>
            </table></div>
          </section>
        )
      })}
      <dl className="flex flex-wrap justify-end gap-x-8 gap-y-2 text-sm" data-testid="sheet-totals">{([["debtorDebt", debtor], ["creditorDebt", creditor]] as const).map(([name, sum]) => <div key={name}><dt className="text-muted-foreground">{s(name)}</dt><dd className="text-right text-base font-semibold tabular-nums">{figure(sum)}</dd></div>)}<div><dt className="text-muted-foreground">{s("result")}</dt><dd className="text-right text-base font-semibold tabular-nums" data-testid="sheet-result">{figure(minus(debtor, creditor))}</dd></div></dl>
    </SettingsPage>
  )
}
