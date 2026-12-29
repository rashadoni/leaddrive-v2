"use client"

/**
 * «Авансовый отчёт» (ERP card 047i, rules D-12.3–D-12.8; the owner's drawing docs/mockups/erp-accountable): on the left what the employee did with the money, on the right how much of
 * it is left and what becomes of that. A taken report is read as it stands, and is corrected in place.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Check, Loader2, NotebookText } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { accountableAddress, firstName, personAddress, PersonPick, reportAddress } from "@/components/erp/accountable-parts"
import { ADDS, AddTile, draftOf, freshRow, ReportRow, rowsOf, Select, type Row } from "@/components/erp/accountable-rows"
import { BackTo } from "@/components/erp/asset-parts"
import { entriesAddress } from "@/components/erp/document-entries"
import { chosen } from "@/components/erp/document-steps"
import { GO, manat } from "@/components/erp/payment-parts"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, BLOCK, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isBelow, isNothing, reportProblems, reportSums, restOf, type PersonGlance, type ReportCard, type ReportPart, type ReportPlace, type ReportProblem } from "@/lib/erp/accountable"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

interface Loaded { report: ReportCard | null; closed: string | null; place: ReportPlace; mayWrite: boolean }
const CASH = "cash", STAYS = "stays"

export function AccountableReportPage({ id }: { id: string | null }) {
  const t = useTranslations("erpWork.accountable")
  const query = useSearchParams()
  const problemText = useErpProblem()
  const organization = query.get(ORGANIZATION_PARAM) ?? "", asked = query.get("person") ?? ""
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async (): Promise<Loaded> => {
    const of = id ? await erpRequest<{ report: ReportCard; closed: string | null }>(`/accountable/reports/${encodeURIComponent(id)}`) : null
    const person = of?.report.personId ?? asked, entity = of?.report.legalEntityId ?? organization
    const { place, mayWrite } = await erpRequest<{ place: ReportPlace; mayWrite: boolean }>(`/accountable/reports/place?${new URLSearchParams({ ...(entity ? { [ORGANIZATION_PARAM]: entity } : {}), ...(person ? { person } : {}), ...(id ? { without: id } : {}) })}`)
    return { report: of?.report ?? null, closed: of?.closed ?? null, place, mayWrite }
  }, [asked, id, organization])
  useEffect(() => {
    let live = true
    load().then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [load, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={accountableAddress(organization)}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  return <Report key={data.report ? `${data.report.id}|${data.report.updatedAt}` : `new|${asked}`} data={data} organization={data.report?.legalEntityId ?? (organization || data.place.legalEntities[0]?.id || "")} asked={asked} onAgain={async () => setData(await load())} />
}

function Report({ data, organization, asked, onAgain }: { data: Loaded; organization: string; asked: string; onAgain: () => Promise<void> }) {
  const t = useTranslations("erpWork.accountable")
  const router = useRouter()
  const problemText = useErpProblem()
  const { report, closed } = data
  const [place, setPlace] = useState(data.place)
  const today = place.now.slice(0, 10)
  const { day: dayText } = useDays(today, true)
  const [editing, setEditing] = useState(report?.state !== "posted" && report?.state !== "marked")
  const [person, setPerson] = useState<PersonGlance | null>(() => (report ? { id: report.personId, name: report.personName, userId: null } : data.place.people.find((one) => one.id === asked) ?? null))
  const [rows, setRows] = useState<Row[]>(() => (report ? rowsOf(report) : []))
  const [open, setOpen] = useState("")
  const [warehouseId, setWarehouseId] = useState(report?.warehouseId ?? data.place.warehouses[0]?.id ?? "")
  const [date, setDate] = useState(report?.date.slice(0, 10) ?? today)
  const [comment, setComment] = useState(report?.comment ?? "")
  const [rest, setRest] = useState<string>("")
  const [wrong, setWrong] = useState<ReportProblem[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState("")
  /** One key for one press as the form stands: pressed twice, it is one report. */
  const [key, setKey] = useState(() => crypto.randomUUID())
  const posted = report?.state === "posted", marked = report?.state === "marked"
  const editable = data.mayWrite && editing && !closed && !marked
  const draft = draftOf(rows), sums = reportSums(draft), held = place.held, left = restOf(held, sums.total)
  const touch = () => { setKey(crypto.randomUUID()); setFailed("") }
  const change = (row: string, next: Partial<Row>) => { touch(); setWrong([]); setRows((before) => before.map((one) => (one.key === row ? { ...one, ...next } : one))) }
  const add = (part: ReportPart) => { const row = freshRow(part, { spentOn: "fuel" }); touch(); setRows([...rows, row]); setOpen(row.key) }
  const wrongOf = (row: Row) => { const no = rows.filter((one) => one.part === row.part).findIndex((one) => one.key === row.key) + 1; return wrong.find((one) => one.part === row.part && one.line === no)?.field ?? "" }
  const pickPerson = async (one: PersonGlance) => {
    touch()
    setPerson(one)
    try { setPlace((await erpRequest<{ place: ReportPlace }>(`/accountable/reports/place?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization, person: one.id })}`)).place) } catch (error) { setFailed(problemText(error)) }
  }
  const refuse = (problems: ReportProblem[]) => {
    setWrong(problems)
    const [first] = problems
    if (first?.part && first.line) setOpen(rows.filter((one) => one.part === first.part)[first.line - 1]?.key ?? "")
  }
  // What becomes of the rest is asked of money that is left, or missing; a posted report has settled it already.
  const asksRest = editable && !posted && Boolean(person) && rows.length > 0 && !isNothing(left)
  const goesTo = rest || (isBelow(left) ? STAYS : CASH)
  const write = async (post: boolean) => {
    if (!person) { setFailed(t("problems.personId")); return }
    const problems = post || posted ? reportProblems({ warehouseId, ...draft }) : []
    if (problems.length) { refuse(problems); return }
    setBusy(post ? "post" : "write")
    setFailed("")
    try {
      const body = {
        legalEntityId: organization, personId: person.id, warehouseId: warehouseId || null, comment, ...draft, key, post,
        ...(report ? { date: date === report.date.slice(0, 10) ? report.date : `${date}T12:00:00`, updatedAt: report.updatedAt } : date === today ? {} : { date: `${date}T12:00:00` }),
        ...(post && asksRest && goesTo !== STAYS ? { rest: goesTo === CASH ? { to: "cash" } : { to: "bank", bankAccountId: goesTo } } : {}),
      }
      const saved = (await erpRequest<{ report: ReportCard }>(report ? `/accountable/reports/${encodeURIComponent(report.id)}` : "/accountable/reports", { method: report ? "PATCH" : "POST", body })).report
      toast.success(t(post ? "accepted" : "kept"))
      if (post) router.push(personAddress(person.id, organization))
      else if (report) await onAgain()
      else router.replace(reportAddress(saved.id))
    } catch (error) {
      if (error instanceof ErpError && error.code === "REPORT_FIELD") refuse([error.more as unknown as ReportProblem])
      setFailed(problemText(error))
    } finally { setBusy("") }
  }
  const press = async (action: "unpost" | "mark" | "unmark") => {
    setBusy(action)
    setFailed("")
    try { await erpRequest(`/accountable/reports/${encodeURIComponent(report!.id)}`, { method: "POST", body: { action } }); await onAgain() } catch (error) { setFailed(problemText(error)) } finally { setBusy("") }
  }
  const lines = wrong.find((one) => one.field === "lines"), stock = wrong.find((one) => one.field === "warehouseId")
  const goods = rows.some((one) => one.part === "goods")
  const spentPart = Number(held) > 0 ? Math.min(100, (Number(sums.total) / Number(held)) * 100) : Number(sums.total) > 0 ? 100 : 0
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="accountable-report-page">
      <BackTo href={person ? personAddress(person.id, organization) : accountableAddress(organization)}>{person?.name ?? t("name")}</BackTo>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        {person && <Badge name={person.name} round />}
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="report-title">{person ? t("reportTitle", { name: firstName(person.name) }) : t("whoseReport")}</h1>
          <p className="text-muted-foreground" data-testid="report-about">{report ? t("reportOf", { number: report.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: dayText(report.date) }) : person ? place.given ? t("wasGiven", { day: dayText(place.given.on), sum: manat(place.given.amount) }) : t("neverGiven") : t("whoseReportText")}</p>
        </div>
        {report && <Tag tone={posted ? "good" : marked ? "bad" : "hot"} testId="report-state">{t(`states.${report.state}`)}</Tag>}
      </section>
      {closed && <p className="rounded-xl bg-muted px-4 py-3" data-testid="report-closed">{t("closed", { day: dayText(closed) })}</p>}
      {!person ? <section className={cn(BLOCK, "@container")}><PersonPick people={place.people} users={place.users} value={null} onPick={(one) => void pickPerson(one)} /></section> : (
        <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <section className={cn(BLOCK, "@container space-y-4")}>
            {editable && <div className="grid gap-2.5 @[40rem]:grid-cols-3">{ADDS.map((one) => <AddTile key={one.part} {...one} onPress={() => add(one.part)} />)}</div>}
            {rows.length > 0 ? <ul className="space-y-1.5" data-testid="report-rows">{rows.map((row) => <ReportRow key={row.key} row={row} place={place} organization={organization} open={open === row.key} editable={editable} arrived={posted} wrong={wrongOf(row)} onOpen={(next) => setOpen(next ? row.key : "")} onChange={(next) => change(row.key, next)} onRemove={() => { touch(); setWrong([]); setRows(rows.filter((one) => one.key !== row.key)) }} />)}</ul>
              : <p className="px-1 py-2 text-muted-foreground" data-testid="report-empty">{t("noRows")}</p>}
            {lines && <FieldProblem text={t("problems.lines")} testId="problem-lines" />}
            {editable ? (
              <div className="grid gap-3 border-t pt-4 @[34rem]:grid-cols-2">
                {goods && <div><Select label={t("whichWarehouse")} value={warehouseId} onChange={(next) => { touch(); setWarehouseId(next) }} options={place.warehouses.map((one) => ({ value: one.id, text: one.name }))} testId="report-warehouse" />{stock && <FieldProblem text={t("problems.warehouseId")} testId="problem-warehouseId" />}</div>}
                <label className="block"><span className="mb-1.5 block font-semibold">{t("reportDay")}</span><input type="date" max={today} value={date} onChange={(event) => { if (event.target.value) { touch(); setDate(event.target.value) } }} className="h-12 w-full rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="report-date" /></label>
                <label className={cn("block", goods && "@[34rem]:col-span-2")}><span className="mb-1.5 block font-semibold">{t("comment")}</span><Input value={comment} maxLength={1000} onChange={(event) => { touch(); setComment(event.target.value) }} className="h-12 rounded-xl text-base" autoComplete="off" data-testid="report-comment" /></label>
              </div>
            ) : (goods || report?.comment) && <p className="border-t pt-3 text-muted-foreground">{[goods && report?.warehouseName ? t("cameTo", { warehouse: report.warehouseName }) : "", report?.comment].filter(Boolean).join(" · ")}</p>}
          </section>
          <section className={cn(BLOCK, "space-y-4 @[62rem]:sticky @[62rem]:top-4")} data-testid="report-sums">
            <div>
              <span className="flex h-5 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className="h-full bg-primary" style={{ width: `${spentPart}%` }} />{!isBelow(left) && !isNothing(left) && <span className="h-full flex-1 bg-[#2ea160]" />}</span>
              <span className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><b className="tabular-nums" data-testid="report-spent">{t("spentSum", { sum: manat(sums.total) })}</b><span className="tabular-nums text-muted-foreground">{t("hadSum", { sum: manat(held) })}</span></span>
            </div>
            <p className="flex flex-wrap items-center justify-between gap-x-4 rounded-2xl bg-primary/8 px-4 py-3.5"><b>{t(isBelow(left) ? "overspent" : "leftSum")}</b><strong className={cn("text-3xl font-extrabold tabular-nums", isBelow(left) && "text-red-700 dark:text-red-300")} data-testid="report-left">{manat(left.replace("-", ""))}</strong></p>
            {Number(sums.vat) > 0 && <p className="text-sm leading-snug text-muted-foreground" data-testid="report-vat">{t("vatAll", { sum: manat(sums.vat) })}</p>}
            {asksRest && (
              <div><h2 className="mb-2.5 text-xl font-extrabold leading-snug">{t(isBelow(left) ? "whatOfOver" : "whatOfRest")}</h2>
                <div className="grid grid-cols-2 gap-2" role="group" data-testid="report-rest">
                  {(isBelow(left) ? [STAYS, CASH] : [CASH, STAYS]).map((one) => <button key={one} type="button" aria-pressed={goesTo === one} onClick={() => setRest(one)} className={cn(chosen(goesTo === one), "flex-col items-start justify-center gap-0.5 px-3.5 py-3")} data-testid={`rest-${one}`}><b className="block font-bold leading-snug">{t(`rest.${isBelow(left) ? "over" : "left"}.${one}.name` as never)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`rest.${isBelow(left) ? "over" : "left"}.${one}.text` as never)}</span></button>)}
                  {place.accounts.map((one) => <button key={one.id} type="button" aria-pressed={goesTo === one.id} onClick={() => setRest(one.id)} className={cn(chosen(goesTo === one.id), "col-span-2 min-h-12 px-3.5")} data-testid={`rest-${one.id}`}><span className="min-w-0 break-words"><b className="font-bold">{t(isBelow(left) ? "fromAccount" : "toAccount")}</b> <span className="text-muted-foreground">{one.name}</span></span></button>)}
                </div></div>
            )}
            {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="report-failed">{failed}</p>}
            {editable && (
              <div className="grid gap-2.5">
                <Button className="min-h-13 w-full text-lg font-bold" disabled={Boolean(busy) || !rows.length} onClick={() => void write(true)} data-testid="report-accept">{busy === "post" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Check className="size-5" aria-hidden />}{t(posted ? "saveChange" : "accept")}</Button>
                {posted ? <Button variant="outline" className="min-h-12 text-base" disabled={Boolean(busy)} onClick={() => { setRows(rowsOf(report)); setWarehouseId(report.warehouseId ?? ""); setDate(report.date.slice(0, 10)); setComment(report.comment); setEditing(false); setWrong([]); setFailed("") }} data-testid="report-leave">{t("dontChange")}</Button>
                  : <Button variant="outline" className="min-h-12 text-base" disabled={Boolean(busy)} onClick={() => void write(false)} data-testid="report-keep">{busy === "write" && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("keep")}</Button>}
              </div>
            )}
            {data.mayWrite && report && !editing && !closed && posted && <Button className="min-h-12 w-full text-base font-semibold" onClick={() => setEditing(true)} data-testid="report-correct">{t("correct")}</Button>}
            {data.mayWrite && report && !closed && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                {posted && <Link href={entriesAddress(report.id)} className={cn("inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="report-entries"><NotebookText className="size-4" aria-hidden /> {t("entries")}</Link>}
                {marked ? <Button variant="outline" disabled={Boolean(busy)} onClick={() => void press("unmark")} data-testid="report-unmark">{t("bringBack")}</Button>
                  : <button type="button" disabled={Boolean(busy)} className="min-h-10 text-sm font-semibold text-muted-foreground hover:text-destructive hover:underline" onClick={() => void press(posted ? "unpost" : "mark")} data-testid="report-undo">{t(posted ? "undo" : "delete")}</button>}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
