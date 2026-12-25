"use client"

/**
 * «Üzləşmə aktı» (ERP card 036; rules R-07, R-08; the owner's pictures docs/mockups/erp-crm-invoices): the act fills itself from the settlements, is read on the
 * paper both sides will sign, and asks one thing — what the other side has in its books. «Таблица» is the program's form.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, ChevronDown, FileText, Loader2, Mail, RefreshCw, Save, Stamp, Trash2, Undo2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { useContractText } from "@/components/erp/document-contract"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { PeriodPills } from "@/components/erp/ledger-parts"
import { PartyPick } from "@/components/erp/party-pick"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { isSum, readSum } from "@/components/erp/payment-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { SettingsPage } from "@/components/erp/settings-page"
import { Badge, Block, BLOCK, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Contract } from "@/lib/erp/contracts"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { documentDateText } from "@/lib/erp/documents"
import { sheetNumber } from "@/lib/erp/operations"
import { actDay, actTotals, inColumns, mirrored, sumWithout, type ActLine, type ActSheet, type ActSide } from "@/lib/erp/reconciliation"
import type { ReconciliationCard, ReconciliationHead } from "@/lib/erp/reconciliation-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

export const RECONCILIATIONS_PAGE = "/accounting/reconciliations"
const sheetAddress = (id: string, form: ActSheet) => `/api/v1/accounting/reconciliations/${encodeURIComponent(id)}/sheet/export?form=${form}`
const SELECT = "mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {children}</Link>
const Wait = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="act-failed">{text}</p> : null)
/** «Bizə borcu», «Bizim borcumuz», «Borc yoxdur». */
const owes = (closing: string) => (!isSum(closing) ? "none" : closing.startsWith("-") ? "we" : "they")

export function ReconciliationsPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const [organization] = useLegalEntityFilter()
  const t = useTranslations("erpWork.act")
  const words = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const guide = useScreenGuide("reconciliations")
  const [data, setData] = useState<{ documents: ReconciliationHead[]; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [shown, setShown] = useState(20)
  useEffect(() => {
    let live = true
    erpRequest<{ documents: ReconciliationHead[]; mayWrite: boolean }>(`/reconciliations${organization ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(organization)}` : ""}`).then((next) => { if (live) setData(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="acts-page">
      <Back href="/accounting/contracts">{t("backToDebts")}</Back>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="documents/signed" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1><p className="max-w-3xl text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>
        {filter}
        {data?.mayWrite && <Button asChild className="min-h-11 px-6 max-sm:w-full"><Link href={`${RECONCILIATIONS_PAGE}/new`} data-testid="act-new">{t("new")}</Link></Button>}
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      {!data ? !failed && <Wait /> : (
        <Block title={t("kept")} testId="acts-list">
          {!data.documents.length ? <p className="text-muted-foreground" data-testid="acts-empty">{t("nothing")}</p> : (
            <ul className="grid gap-1">{data.documents.slice(0, shown).map((one) => (
              <li key={one.id}><Link href={`${RECONCILIATIONS_PAGE}/${one.id}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl p-2 hover:bg-muted/60" data-testid={`act-${one.id}`}>
                <Badge name={one.counterpartyName} round size="sm" />
                <span className="min-w-0 flex-1 basis-52"><b className={cn("block break-words leading-snug", one.state === "marked" && "text-muted-foreground line-through")}>{one.counterpartyName}</b><span className="text-sm text-muted-foreground">{actDay(one.dateFrom)} – {actDay(one.dateTo)} · {one.number}</span></span>
                {one.state === "marked" ? <Tag tone="bad">{words("states.marked")}</Tag> : one.totals.difference !== null && isSum(one.totals.difference) ? <Tag tone="bad">{t("differs", { sum: manat(sumWithout(one.totals.difference)) })}</Tag> : one.agreed && <Tag tone="good">{t("isAgreed")}</Tag>}
                <span className="ml-auto text-right"><b className="block whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(sumWithout(one.totals.closing))}</b><span className="text-sm text-muted-foreground">{t(`owes.${owes(one.totals.closing)}`)}</span></span>
              </Link></li>
            ))}</ul>
          )}
          {data.documents.length > shown && <Button variant="ghost" className={cn("mt-2 min-h-11", GO)} onClick={() => setShown((before) => before + 50)}>{t("more")}</Button>}
        </Block>
      )}
    </div>
  )
}

interface Start { now: string; legalEntities: { id: string; name: string }[] }
interface Form { legalEntityId: string; date: string; counterpartyId: string; counterpartyName: string; contractId: string | null; side: ActSide | null; dateFrom: string; dateTo: string; agreed: boolean; opening: string; /** As it is typed. */ theirs: string; comment: string; lines: ActLine[] }
const quarter = (day: string) => { const start = Math.floor((Number(day.slice(5, 7)) - 1) / 3) * 3 + 1, year = day.slice(0, 4); return { from: `${year}-${String(start).padStart(2, "0")}-01`, to: day.slice(0, 10) } }

export function ReconciliationPage() {
  const t = useTranslations("erpWork.act")
  const params = useParams<{ id: string }>()
  const query = useSearchParams()
  const problemText = useErpProblem()
  const id = params?.id && params.id !== "new" ? params.id : null
  const [data, setData] = useState<{ of: string; start: Start; saved: ReconciliationCard | null; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [look, setLook] = useLook()
  useEffect(() => {
    let live = true
    const read = async () => {
      const own = id ? await erpRequest<{ act: ReconciliationCard; mayWrite: boolean }>(`/reconciliations/${encodeURIComponent(id)}`) : null
      const start = await erpRequest<Start>("/payments/new")
      return { of: id ?? "", start, saved: own?.act ?? null, mayWrite: own?.mayWrite ?? true }
    }
    read().then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText])
  if (!data || data.of !== (id ?? "") || !look) return <div className="flex-1 space-y-4 p-4 md:p-6"><Back href={RECONCILIATIONS_PAGE}>{t("title")}</Back>{failed ? <Failed text={failed} /> : <Wait />}</div>
  return <ActOpened key={`${data.of}|${data.saved?.updatedAt ?? ""}`} start={data.start} saved={data.saved} mayWrite={data.mayWrite} asked={{ id: query?.get("counterparty") ?? "", name: query?.get("name") ?? "" }} look={look} setLook={setLook} take={(saved) => setData((before) => before && { ...before, saved })} />
}

function ActOpened({ start, saved, mayWrite, asked, look, setLook, take }: { start: Start; saved: ReconciliationCard | null; mayWrite: boolean; asked: { id: string; name: string }; look: "simple" | "sheet"; setLook: (look: "simple" | "sheet") => void; take: (saved: ReconciliationCard) => void }) {
  const t = useTranslations("erpWork.act")
  const s = useTranslations("erpWork.act.sheet")
  const words = useTranslations("erpDocuments")
  const router = useRouter()
  const problemText = useErpProblem()
  const guide = useScreenGuide("reconciliations")
  const contractText = useContractText()
  const { day } = useDays(start.now.slice(0, 10), true)
  const today = start.now.slice(0, 10)
  const [form, setForm] = useState<Form>(() => (saved ? { ...saved, theirs: saved.theirs === null ? "" : figure(sumWithout(saved.theirs)) } : {
    legalEntityId: start.legalEntities.length === 1 ? start.legalEntities[0].id : "", date: start.now, counterpartyId: asked.id, counterpartyName: asked.name, contractId: null, side: null, dateFrom: quarter(today).from, dateTo: quarter(today).to, agreed: false, opening: "0.00", theirs: "", comment: "", lines: [],
  }))
  const [partySide, setPartySide] = useState<"customer" | "supplier">("customer")
  const [contracts, setContracts] = useState<Contract[]>([])
  const [filled, setFilled] = useState(saved ? "saved" : "")
  const [again, setAgain] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [dirty, setDirty] = useState(false)
  const [more, setMore] = useState(false)
  const [wrong, setWrong] = useState("")
  const guard = useLeaveGuard(dirty)
  const marked = saved?.state === "marked", editable = mayWrite && !marked
  const place = form.legalEntityId && form.counterpartyId ? new URLSearchParams({ organization: form.legalEntityId, counterparty: form.counterpartyId, from: form.dateFrom, to: form.dateTo, ...(form.contractId ? { contract: form.contractId } : {}), ...(form.side ? { side: form.side } : {}) }).toString() : ""
  const [savedPlace] = useState(saved ? place : "")
  const stands = again === 0 && place === savedPlace && savedPlace !== ""
  useEffect(() => {
    if (!place) return
    let live = true
    erpRequest<{ opening: string; lines: ActLine[]; contracts: Contract[] }>(`/reconciliations/fill?${place}`).then((next) => {
      if (!live) return
      setContracts(next.contracts)
      setFilled(place)
      // A kept act stays as it was signed until a person asks to fill it again.
      if (!stands) setForm((before) => ({ ...before, opening: next.opening, lines: next.lines }))
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [again, place, problemText, stands])
  const change = (next: Partial<Form>) => { setDirty(true); setFailed(""); setWrong(""); setForm((before) => ({ ...before, ...next })) }
  const ready = Boolean(place) && (filled === place || stands)
  const said = form.theirs.trim() ? readSum(form.theirs) : null
  const bare = actTotals({ opening: form.opening, theirs: null, lines: form.lines })
  // What they told is on the same side as ours: a person types the sum, not its sign.
  const theirs = said === null ? null : bare.closing.startsWith("-") && isSum(said) ? `-${said}` : said
  const totals = actTotals({ opening: form.opening, theirs, lines: form.lines })
  const flow = useMemo(() => {
    const all = (side: "debit" | "credit", word: string) => form.lines.filter((line) => isSum(line[side])).every((line) => line.ours.startsWith(word))
    return { up: all("debit", "Продажа") ? "shipped" : all("debit", "Оплата") ? "wePaid" : "more", down: all("credit", "Оплата") ? "theyPaid" : all("credit", "Приход") ? "weTook" : "less" }
  }, [form.lines])

  const save = async (): Promise<ReconciliationCard | null> => {
    if (busy) return null
    if (!form.legalEntityId || !form.counterpartyId) { setWrong(!form.legalEntityId ? "legalEntityId" : "counterpartyId"); return null }
    if (form.theirs.trim() && said === null) { setWrong("theirs"); return null }
    setBusy(true)
    setFailed("")
    const body = { legalEntityId: form.legalEntityId, date: form.date, counterpartyId: form.counterpartyId, contractId: form.contractId, side: form.side, dateFrom: form.dateFrom, dateTo: form.dateTo, agreed: form.agreed, opening: form.opening, theirs, comment: form.comment, lines: form.lines }
    try {
      const { act } = saved ? await erpRequest<{ act: ReconciliationCard }>(`/reconciliations/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } }) : await erpRequest<{ act: ReconciliationCard }>("/reconciliations", { method: "POST", body })
      setDirty(false)
      if (saved) take(act)
      else router.replace(`${RECONCILIATIONS_PAGE}/${act.id}`)
      return act
    } catch (error) { setFailed(problemText(error)); return null } finally { setBusy(false) }
  }
  /** The sheet is of what is kept: an act that was changed is written first. */
  const print = async (sheet: ActSheet) => {
    const act = saved && !dirty ? saved : await save()
    if (act) window.open(sheetAddress(act.id, sheet), "_blank")
  }
  const mark = async (next: boolean) => {
    if (!saved || busy) return
    setBusy(true)
    try { take((await erpRequest<{ act: ReconciliationCard }>(`/reconciliations/${encodeURIComponent(saved.id)}/mark`, { method: "POST", body: { marked: next } })).act) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const looks = <LookSwitch look={look} onChange={setLook} />
  const ours = start.legalEntities.find((one) => one.id === form.legalEntityId)?.name ?? saved?.legalEntityName ?? ""
  const quiet = editable || marked ? <Button variant="ghost" className="min-h-11" aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="act-more">{t("moreActions")} <ChevronDown className="size-4" aria-hidden /></Button> : null
  const markButton = saved && mayWrite && <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void mark(!marked)} data-testid={marked ? "command-unmark" : "command-mark"}>{marked ? <Undo2 className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} {words(`commands.${marked ? "unmark" : "mark"}`)}</Button>
  const contractPick = <select id="act-contract" aria-label={t("contract")} value={form.contractId ?? (form.side ? `side:${form.side}` : "")} disabled={!editable} onChange={(event) => { const next = event.target.value; change(next.startsWith("side:") ? { contractId: null, side: next.slice(5) as ActSide } : { contractId: next || null, side: null }) }} className={cn(SELECT, "mt-0 h-11")} data-testid="act-contract">
    <option value="">{t("allContracts")}</option><option value="side:customer">{t("sides.customer")}</option><option value="side:supplier">{t("sides.supplier")}</option>{contracts.map((one) => <option key={one.id} value={one.id}>{contractText(one)}</option>)}
  </select>
  const agreed = <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-muted/60 p-3.5"><input type="checkbox" checked={form.agreed} disabled={!editable} onChange={(event) => change({ agreed: event.target.checked })} className="accent-orange-600 size-5 shrink-0" data-testid="act-agreed" /><span><b className="block leading-snug">{t("agreed")}</b><span className="text-sm text-muted-foreground">{t("agreedText")}</span></span></label>

  if (look === "sheet") {
    const field = (name: string, id: string, content: ReactNode) => <div><Label htmlFor={id}>{name}</Label>{content}</div>
    return (
      <>
        <SettingsPage back={{ href: RECONCILIATIONS_PAGE, label: t("title") }} title={<span className={cn(marked && "text-muted-foreground line-through")} data-testid="act-title">{saved ? `${words("kinds.reconciliation")} ${words("numberOfDate", { number: saved.number, date: documentDateText(saved.date) })}` : s("creating")}</span>} actions={(
          <div className="flex flex-wrap gap-2" data-testid="act-commands">
            {editable && <Button disabled={busy} onClick={() => void save()} data-testid="command-write"><Save className="size-4" aria-hidden /> {words("commands.write")}</Button>}
            {(["plain", "stamped", "envelope"] as const).map((sheet) => <Button key={sheet} variant="outline" disabled={busy || (!saved && !editable)} onClick={() => void print(sheet)} data-testid={`print-${sheet}`}>{s(`prints.${sheet}`)}</Button>)}
            {markButton}
          </div>
        )}>
          <div className="flex justify-end">{looks}</div>
          <Failed text={failed} />
          <section className="grid gap-4 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-3" data-testid="act-sheet">
            {field(s("party"), "document-counterparty", <><CounterpartyPicker form={{ counterpartyName: form.counterpartyName }} disabled={!editable} invalid={wrong === "counterpartyId"} onPick={(one) => change({ counterpartyId: one.id, counterpartyName: one.name, contractId: null })} />{wrong === "counterpartyId" && <FieldProblem text={t("problems.counterpartyId")} testId="problem-counterpartyId" />}</>)}
            {field(s("contract"), "act-contract", <div className="mt-1.5">{contractPick}</div>)}
            {field(s("organization"), "act-organization", <><select id="act-organization" value={form.legalEntityId} disabled={!editable} onChange={(event) => change({ legalEntityId: event.target.value, contractId: null })} className={SELECT} data-testid="sheet-organization"><option value="" />{start.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{wrong === "legalEntityId" && <FieldProblem text={t("problems.legalEntityId")} testId="problem-legalEntityId" />}</>)}
            {field(s("from"), "act-from", <Input id="act-from" type="date" value={form.dateFrom} disabled={!editable} onChange={(event) => event.target.value && event.target.value <= form.dateTo && change({ dateFrom: event.target.value })} className="mt-1.5 tabular-nums" data-testid="sheet-from" />)}
            {field(s("to"), "act-to", <Input id="act-to" type="date" value={form.dateTo} disabled={!editable} onChange={(event) => event.target.value && event.target.value >= form.dateFrom && change({ dateTo: event.target.value })} className="mt-1.5 tabular-nums" data-testid="sheet-to" />)}
            {field(s("currency"), "act-currency", <Input id="act-currency" value={BOOKS_CURRENCY} readOnly className="mt-1.5 bg-muted/40" />)}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.agreed} disabled={!editable} onChange={(event) => change({ agreed: event.target.checked })} className="accent-orange-600 size-4" data-testid="act-agreed" />{s("agreed")}</label>
            {field(s("comment"), "act-comment", <Input id="act-comment" value={form.comment} disabled={!editable} maxLength={1000} onChange={(event) => change({ comment: event.target.value })} className="mt-1.5" autoComplete="off" />)}
          </section>
          <section className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b p-3">{editable && <Button variant="outline" size="sm" disabled={!place} onClick={() => { setDirty(true); setAgain((before) => before + 1) }} data-testid="act-fill"><RefreshCw className="size-4" aria-hidden /> {s("fill")}</Button>}<span className="ml-auto text-sm">{s("opening")}: <b className="tabular-nums" data-testid="sheet-opening">{figure(totals.opening)}</b></span></div>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="act-table">
              <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground"><th className="px-3 py-2">№</th><th className="px-3 py-2">{s("date")}</th><th className="px-3 py-2">{s("said")}</th><th className="px-3 py-2 text-right">{s("debit")}</th><th className="px-3 py-2 text-right">{s("credit")}</th></tr></thead>
              <tbody>{!form.lines.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">{t("noMoves")}</td></tr>}
                {form.lines.map((line, index) => <tr key={index} className="border-b last:border-0"><td className="px-3 py-1.5 tabular-nums">{index + 1}</td><td className="px-3 py-1.5 tabular-nums">{actDay(line.date)}</td><td className="px-3 py-1.5">{line.ours}</td><td className="px-3 py-1.5 text-right tabular-nums">{isSum(line.debit) ? figure(line.debit) : ""}</td><td className="px-3 py-1.5 text-right tabular-nums">{isSum(line.credit) ? figure(line.credit) : ""}</td></tr>)}</tbody>
            </table></div>
            <dl className="flex flex-wrap items-end justify-end gap-x-8 gap-y-2 border-t p-3 text-sm" data-testid="act-totals">
              <div><dt className="text-muted-foreground">{s("closing")}</dt><dd className="text-right text-base font-semibold tabular-nums" data-testid="sheet-closing">{figure(totals.closing)}</dd></div>
              <div><dt><Label htmlFor="act-theirs">{t("theirs")}</Label></dt><dd><Input id="act-theirs" value={form.theirs} inputMode="decimal" disabled={!editable} onChange={(event) => change({ theirs: event.target.value })} className="h-8 w-32 text-right tabular-nums" data-testid="act-theirs" /></dd></div>
              <div><dt className="text-muted-foreground">{s("difference")}</dt><dd className="text-right text-base font-semibold tabular-nums" data-testid="sheet-difference">{totals.difference === null ? "—" : figure(totals.difference)}</dd></div>
            </dl>
            {wrong === "theirs" && <div className="p-3"><FieldProblem text={t("problems.theirs")} testId="problem-theirs" /></div>}
          </section>
        </SettingsPage>
        <LeaveGuardDialog guard={guard} />
      </>
    )
  }
  const tile = (name: string, value: string, tone = "", testId = "") => <div className={cn("min-w-0 rounded-2xl px-4 py-3", tone || "bg-muted/60")} data-testid={testId}><span className="block text-sm leading-snug text-muted-foreground">{name}</span><b className="block whitespace-nowrap text-xl font-extrabold tabular-nums">{figure(value)}</b></div>
  const sign = (one: string) => <span className="self-center text-2xl font-bold text-muted-foreground max-sm:hidden" aria-hidden>{one}</span>
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="act-page">
      <Back href={RECONCILIATIONS_PAGE}>{t("title")}</Back>
      <section className={BLOCK}>
        <div className="mb-4 flex flex-wrap items-center gap-3.5"><Picture name="documents/signed" size="lg" /><div className="min-w-0 flex-1 basis-52"><h1 className={cn("text-2xl font-extrabold leading-tight", marked && "text-muted-foreground line-through")} data-testid="act-title">{t("title")}{saved ? ` ${sheetNumber(saved.number)}` : ""}</h1><p className="text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>{looks}</div>
        {guide.open && <div className="mb-4"><GuidePanel guide={guide} /></div>}
        <Failed text={failed} />
        {start.legalEntities.length > 1 && <div className="mb-4 flex flex-wrap gap-2">{start.legalEntities.map((one) => <Pill key={one.id} on={form.legalEntityId === one.id} onPress={() => editable && change({ legalEntityId: one.id, contractId: null })} testId={`entity-${one.id}`}>{one.name}</Pill>)}</div>}
        {wrong === "legalEntityId" && <FieldProblem text={t("problems.legalEntityId")} testId="problem-legalEntityId" />}
        {!form.counterpartyId ? (
          <><div className="mb-4 flex flex-wrap gap-2">{(["customer", "supplier"] as const).map((one) => <Pill key={one} on={partySide === one} onPress={() => setPartySide(one)} testId={`party-side-${one}`}>{t(`who.${one}`)}</Pill>)}</div>
            <PartyPick side={partySide} organization={form.legalEntityId} problem={wrong === "counterpartyId" ? t("problems.counterpartyId") : ""} onPick={(one) => change({ counterpartyId: one.id, counterpartyName: one.name, contractId: null, side: null })} /></>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3" data-testid="party-chosen"><Badge name={form.counterpartyName} round /><b className="min-w-0 flex-1 basis-40 break-words text-lg leading-tight">{form.counterpartyName}</b><div className="w-full max-w-72">{contractPick}</div>{editable && <Button variant="outline" className="min-h-11" onClick={() => change({ counterpartyId: "", counterpartyName: "", contractId: null, side: null, lines: [], opening: "0.00" })} data-testid="party-change">{t("anotherParty")}</Button>}</div>
            {editable && <div className="mt-4"><PeriodPills today={today} until={today} value={{ from: form.dateFrom, to: form.dateTo }} onPick={(period) => change({ dateFrom: period.from ?? form.dateFrom, dateTo: period.to })} /></div>}
            {!ready ? <Wait /> : (
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap" data-testid="act-flow">
                {tile(day(form.dateFrom), totals.opening, "", "flow-opening")}{sign("+")}{tile(t(`flow.${flow.up}` as never), totals.debit, "", "flow-debit")}{sign("−")}{tile(t(`flow.${flow.down}` as never), totals.credit, "bg-emerald-600/12", "flow-credit")}{sign("=")}
                {tile(t(`owesOn.${owes(totals.closing)}`, { day: day(form.dateTo) }), sumWithout(totals.closing), "bg-primary/10", "flow-closing")}
              </div>
            )}
          </>
        )}
      </section>
      {form.counterpartyId && ready && (
        <div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <ActPaper form={form} totals={totals} ours={ours} />
          <div className="grid gap-4">
            <Block title={t("whatTheirs")}>
              <span className="flex items-center gap-2.5"><Input value={form.theirs} inputMode="decimal" placeholder="0,00" disabled={!editable} aria-label={t("whatTheirs")} onChange={(event) => change({ theirs: event.target.value })} className="h-14 max-w-56 rounded-xl text-2xl font-extrabold tabular-nums md:text-2xl" data-testid="act-theirs" /><b className="text-xl">₼</b></span>
              {wrong === "theirs" && <FieldProblem text={t("problems.theirs")} testId="problem-theirs" />}
              {totals.difference === null ? <p className="mt-3 text-sm leading-snug text-muted-foreground">{t("theirsText")}</p> : isSum(totals.difference)
                ? <p className="mt-3 rounded-2xl bg-destructive/8 px-4 py-3 leading-snug" data-testid="act-difference"><b className="block">{t("differs", { sum: manat(sumWithout(totals.difference)) })}</b>{t("differsText")}</p>
                : <p className="mt-3 rounded-2xl bg-emerald-600/12 px-4 py-3 font-semibold" data-testid="act-equal">{t("equal")}</p>}
              <div className="mt-4">{agreed}</div>
            </Block>
            <Block title={t("give")}>
              <div className="grid gap-2.5">
                <Button className="min-h-12 text-base" disabled={busy || (!saved && !editable)} onClick={() => void print("stamped")} data-testid="print-stamped">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Stamp className="size-4" aria-hidden />} {t("prints.stamped")}</Button>
                <Button variant="outline" className="min-h-12" disabled={busy || (!saved && !editable)} onClick={() => void print("plain")} data-testid="print-plain"><FileText className="size-4" aria-hidden /> {t("prints.plain")}</Button>
                {editable && (dirty || !saved) && <Button variant="outline" className="min-h-12" disabled={busy} onClick={() => void save()} data-testid="act-save"><Check className="size-4" aria-hidden /> {t("save")}</Button>}
                {quiet}
                {more && <><Button variant="outline" className="min-h-11" disabled={busy || (!saved && !editable)} onClick={() => void print("envelope")} data-testid="print-envelope"><Mail className="size-4" aria-hidden /> {t("prints.envelope")}</Button>{editable && saved && <Button variant="outline" className="min-h-11" onClick={() => { setDirty(true); setAgain((before) => before + 1) }} data-testid="act-fill"><RefreshCw className="size-4" aria-hidden /> {t("fillAgain")}</Button>}{markButton}</>}
              </div>
            </Block>
          </div>
        </div>
      )}
      <LeaveGuardDialog guard={guard} />
    </div>
  )
}

/** The act as both sides will sign it: our half and its mirror. On white in both themes, in Azerbaijani, as the sheet itself. */
function ActPaper({ form, totals, ours }: { form: Form; totals: ReturnType<typeof actTotals>; ours: string }) {
  const t = useTranslations("erpWork.act")
  const [all, setAll] = useState(false)
  const shown = all ? form.lines : form.lines.slice(-12)
  const cell = (sum: string) => (isSum(sum) ? figure(sum) : "")
  const half = (side: "ours" | "theirs") => {
    const of = <T extends { debit: string; credit: string }>(one: T) => (side === "ours" ? one : mirrored(one))
    const row = (key: string, name: string, one: { debit: string; credit: string }, bold = false) => { const at = of(one); return <tr key={key} className={cn("border-b border-[#ece7e1] align-top", bold && "font-bold")}><td className="py-1.5 pr-2">{name}</td><td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{cell(at.debit)}</td><td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{cell(at.credit)}</td></tr> }
    return (
      <table className="w-full border-collapse self-start" data-testid={`paper-${side}`}>
        <thead><tr><th colSpan={3} className="break-words pb-2 text-left text-[0.92rem]">{side === "ours" ? ours : form.counterpartyName}</th></tr><tr className="border-b border-[#ece7e1] text-[#7a726a]"><th className="py-1 text-left font-normal">Əməliyyat</th><th className="py-1 text-right font-normal">Debet</th><th className="py-1 text-right font-normal">Kredit</th></tr></thead>
        <tbody>{row("opening", "Dövrün əvvəlinə qalıq", inColumns(totals.opening))}{shown.map((line, index) => row(`${line.documentId}-${index}`, line[side], line))}{row("turnover", "Dövr üzrə dövriyyə", totals, true)}{row("closing", "Dövrün sonuna qalıq", inColumns(totals.closing), true)}</tbody>
      </table>
    )
  }
  return (
    <section className="rounded-lg bg-white px-5 py-6 text-[0.82rem] leading-relaxed text-[#26221e] shadow-md ring-1 ring-black/5" data-testid="act-paper">
      <h2 className="mb-2 text-center text-lg font-bold">Qarşılıqlı Üzləşmə Aktı</h2>
      <p className="mb-4 text-[#7a726a]">Biz aşağıda imza edənlər, {ours} və {form.counterpartyName}, {actDay(form.dateFrom)} – {actDay(form.dateTo)} dövrü üzrə qarşılıqlı hesablaşmaların vəziyyətini yoxladıq:</p>
      {form.lines.length > shown.length && <button type="button" onClick={() => setAll(true)} className="mb-3 min-h-9 font-semibold text-orange-800 hover:underline" data-testid="paper-all">{t("showAll", { count: form.lines.length })}</button>}
      <div className="grid gap-6 @[44rem]:grid-cols-2">{half("ours")}{half("theirs")}</div>
      <p className="mt-4">{isSum(totals.closing) ? `${actDay(form.dateTo)} tarixinə ${totals.closing.startsWith("-") ? form.counterpartyName : ours} xeyrinə borc ${figure(sumWithout(totals.closing))} AZN təşkil edir.` : `${actDay(form.dateTo)} tarixinə tərəflərin bir-birinə borcu yoxdur.`}</p>
    </section>
  )
}
