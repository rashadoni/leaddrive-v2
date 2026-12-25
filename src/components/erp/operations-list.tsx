"use client"

/**
 * «Записано в учёт вручную» (ERP card 027, rule D-4.1; the owner's pictures docs/mockups/erp-operations): the two things
 * done by hand — a sum from one account to another, and a document taken back — and what was done so far. «Таблица» is the
 * program's journal «Операции, введенные вручную».
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, ChevronDown, Loader2, NotebookText, Plus, Printer } from "lucide-react"
import { entriesAddress } from "@/components/erp/document-entries"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { useMonthOnly, useReversedWords } from "@/components/erp/operation-reversal"
import { isBelow, MINUS, noteAddress, signed } from "@/components/erp/operation-parts"
import { OPERATIONS_PAGE } from "@/components/erp/operation-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { BLOCK, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { documentDateText } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { OperationHead } from "@/lib/erp/operations-store"
import type { OperationType } from "@/lib/erp/operations"
import { cn } from "@/lib/utils"

interface Journal { operations: OperationHead[]; more: boolean; today: string; mayWrite: boolean }
const FIRST = 12
const NEXT = 30
const NEW = { manual: `${OPERATIONS_PAGE}/new`, reversal: `${OPERATIONS_PAGE}/reversal` } as const

export function OperationsPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.operations")
  const books = useTranslations("erpWork.entries")
  const problemText = useErpProblem()
  const guide = useScreenGuide("operations")
  const [look, setLook] = useLook()
  const [organization] = useLegalEntityFilter()
  const [data, setData] = useState<{ of: string; journal: Journal } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<Journal>(`/operations${organization ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(organization)}` : ""}`)
      .then((journal) => { if (live) { setData({ of: organization, journal }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  const journal = data?.of === organization ? data.journal : null
  const query = organization ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(organization)}` : ""
  /** One organization has nothing to choose from. */
  const several = Boolean(organization) || new Set(journal?.operations.map((one) => one.legalEntityId)).size > 1
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="operations-page">
      <Link href="/accounting" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {books("back")}</Link>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="manual" size="lg" />
        <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t(look === "sheet" ? "sheet.journal" : "title")}</h1><p className="max-w-3xl text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>
        {look && <LookSwitch look={look} onChange={setLook} />}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="operations-failed">{failed}</p>}
      {!journal || !look ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : look === "sheet" ? (
        <JournalTable journal={journal} query={query} filter={filter} />
      ) : (
        <>
          {journal.mayWrite && (
            <div className="grid gap-4 @[44rem]:grid-cols-2">
              {(["manual", "reversal"] as const).map((one) => (
                <Link key={one} href={`${NEW[one]}${query}`} data-testid={`new-${one}`} className={cn(BLOCK, "flex items-center gap-4 border-2 border-transparent transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
                  <Picture name={one} size="lg" /><span className="min-w-0"><b className="block text-xl font-extrabold leading-tight">{t(`jobs.${one}`)}</b><span className="mt-1 block leading-snug text-muted-foreground">{t(`jobs.${one}Text`)}</span></span>
                </Link>
              ))}
            </div>
          )}
          {several && filter && <div className="flex justify-end">{filter}</div>}
          <Written journal={journal} several={several} />
        </>
      )}
    </div>
  )
}

/** What was written, by months, the newest first. */
function Written({ journal, several }: { journal: Journal; several: boolean }) {
  const t = useTranslations("erpWork.operations")
  const monthOnly = useMonthOnly()
  /** «Декабрь»; of another year — with it. */
  const monthName = (month: string) => { const name = monthOnly(month); return `${name.charAt(0).toUpperCase()}${name.slice(1)}${month.slice(0, 4) === journal.today.slice(0, 4) ? "" : ` ${month.slice(0, 4)}`}` }
  const { moment, day } = useDays(journal.today)
  const inside = useDays(journal.today, true)
  const words = useReversedWords()
  const [only, setOnly] = useState<OperationType | null>(null)
  const [shown, setShown] = useState(FIRST)
  const { operations } = journal
  const count = (type: OperationType) => operations.filter((one) => one.type === type).length
  const found = only ? operations.filter((one) => one.type === only) : operations
  const months = useMemo(() => {
    const parts: { month: string; rows: OperationHead[] }[] = []
    for (const one of found.slice(0, shown)) {
      const month = one.date.slice(0, 7)
      if (parts.at(-1)?.month !== month) parts.push({ month, rows: [] })
      parts.at(-1)!.rows.push(one)
    }
    return parts
  }, [found, shown])
  if (!operations.length) {
    return (
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid="operations-empty">
        <Picture name="manual" /><div className="min-w-0 flex-1 basis-56"><h2 className="text-lg font-bold leading-tight">{t("empty")}</h2><p className="text-muted-foreground">{t("emptyText")}</p></div>
      </section>
    )
  }
  const inMonth = (month: string) => found.filter((one) => one.date.slice(0, 7) === month).length
  const pills = count("manual") > 0 && count("reversal") > 0 && (
    <div className="flex flex-wrap gap-2" role="group" aria-label={t("show")}>
      <Pill on={!only} onPress={() => setOnly(null)} testId="show-all">{t("all")} {operations.length}</Pill>
      <Pill on={only === "manual"} onPress={() => setOnly("manual")} testId="show-manual">{t("byHand")} {count("manual")}</Pill>
      <Pill on={only === "reversal"} onPress={() => setOnly("reversal")} testId="show-reversal">{t("reversals")} {count("reversal")}</Pill>
    </div>
  )
  return (
    <section className={cn(BLOCK, "@container")} data-testid="operations-written">
      {months.map(({ month, rows }, index) => (
        <div key={month} className={cn(index > 0 && "mt-6")} data-testid={`month-${month}`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-extrabold leading-tight">{t("inMonth", { month: monthName(month), count: inMonth(month) })}</h2>{index === 0 && pills}</div>
          <ul className="grid gap-2.5">
            {rows.map((one) => {
              const marked = one.state === "marked"
              const about = [moment(one.date), one.number, one.type === "reversal" && one.reversed ? t("documentOf", { day: inside.day(one.reversed.date) }) : one.authorName, several ? one.legalEntityName : ""].filter(Boolean).join(" · ")
              const amount = one.type === "manual" ? one.amount : one.worth
              return (
                <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-muted/60 p-3" data-testid={`operation-${one.id}`}>
                  <Picture name={one.type === "manual" ? "manual" : "reversal"} />
                  <span className="min-w-0 flex-1 basis-52"><Link href={`${OPERATIONS_PAGE}/${one.id}`} className={cn("block break-words text-[1.05rem] font-bold leading-snug hover:underline", marked && "text-muted-foreground line-through")}>{one.content || (one.type === "manual" ? t("noContent") : words.taken(one.reversed))}</Link><span className="block text-sm leading-snug text-muted-foreground">{about}</span></span>
                  {marked ? <Tag>{t("marked")}</Tag> : <b className={cn("whitespace-nowrap text-xl font-extrabold tabular-nums @max-[44rem]:order-last @max-[44rem]:mr-auto", isBelow(amount) && MINUS)}>{signed(amount)} ₼</b>}
                  <span className="flex gap-2 @max-[44rem]:order-last @max-[44rem]:basis-full"><Button asChild variant="outline" className="min-h-11 bg-card @max-[44rem]:flex-1"><Link href={`${OPERATIONS_PAGE}/${one.id}`} data-testid={`open-${one.id}`}>{t("whatWritten")}</Link></Button>{!marked && <Button asChild variant="outline" className="min-h-11 bg-card @max-[44rem]:flex-1"><a href={noteAddress(one.id)} target="_blank" rel="noreferrer" data-testid={`note-${one.id}`}>{t("noteButton")}</a></Button>}</span>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      {found.length > shown && <Button variant="ghost" className="mt-3 min-h-11 text-orange-800 dark:text-orange-300" onClick={() => setShown((before) => before + NEXT)} data-testid="show-more">{t("showMore", { count: Math.min(NEXT, found.length - shown) })}</Button>}
      {journal.more && found.length <= shown && <p className="mt-3 text-sm text-muted-foreground">{t("onlyNewest", { count: operations.length, day: day(operations.at(-1)!.date) })}</p>}
    </section>
  )
}

/** The journal as the program has it: a row is chosen by a press, the commands above are about it (rule D-4.1). */
function JournalTable({ journal, query, filter }: { journal: Journal; query: string; filter?: ReactNode }) {
  const t = useTranslations("erpWork.operations.sheet")
  const words = useTranslations("erpDocuments")
  const reports = useTranslations("erpReports.names")
  const router = useRouter()
  const [chosen, setChosen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [shown, setShown] = useState(100)
  const { operations, mayWrite } = journal
  const one = operations.find((row) => row.id === chosen) ?? null
  const stands = one !== null && one.state === "posted"
  const head = "px-3 py-2.5"
  return (
    <section className="rounded-xl border bg-card" data-testid="operations-sheet">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        {mayWrite && (
          <div className="relative" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setCreating(false) }}>
            <Button onClick={() => setCreating((open) => !open)} aria-expanded={creating} aria-haspopup="menu" data-testid="command-create"><Plus className="size-4" aria-hidden /> {words("commands.create")} <ChevronDown className="size-4" aria-hidden /></Button>
            {creating && <ul role="menu" className="absolute left-0 z-30 mt-1 min-w-56 rounded-lg border bg-popover p-1 shadow-md" data-testid="create-menu">{(["manual", "reversal"] as const).map((type) => <li key={type} role="none"><Link role="menuitem" href={`${NEW[type]}${query}`} className="block rounded-md px-3 py-2 text-sm hover:bg-accent" data-testid={`create-${type}`}>{t(`types.${type}`)}</Link></li>)}</ul>}
          </div>
        )}
        <Button variant="outline" disabled={!stands} onClick={() => one && router.push(entriesAddress(one.id))} data-testid="command-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Button>
        <Button variant="outline" disabled={!stands} onClick={() => one && window.open(noteAddress(one.id), "_blank")} data-testid="command-note"><Printer className="size-4" aria-hidden /> {t("note")}</Button>
        {/* «Операции → Журнал проводок» of the program (rule D-7.11). */}
        <Button asChild variant="outline"><Link href="/accounting/reports/journal" data-testid="command-journal">{reports("journal")}</Link></Button>
        {filter && <span className="ml-auto">{filter}</span>}
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm" data-testid="operations-table">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"><th className={head}>{words("head.date")}</th><th className={head}>{words("head.number")}</th><th className={cn(head, "text-right")}>{t("amount")}</th><th className={head}>{t("content")}</th><th className={head}>{words("head.organization")}</th><th className={head}>{words("head.comment")}</th><th className={head}>{words("head.responsible")}</th></tr></thead>
          <tbody>
            {!operations.length && <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground" data-testid="table-empty">{t("empty")}</td></tr>}
            {operations.slice(0, shown).map((row) => (
              <tr key={row.id} aria-selected={chosen === row.id} onClick={() => setChosen(row.id)} onDoubleClick={() => router.push(`${OPERATIONS_PAGE}/${row.id}`)} data-testid={`row-${row.id}`} className={cn("cursor-default border-b last:border-b-0 hover:bg-muted/40", chosen === row.id && "bg-primary/10 hover:bg-primary/10", row.state === "marked" && "text-muted-foreground line-through")}>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{documentDateText(row.date)}</td>
                <td className="whitespace-nowrap px-3 py-2"><Link href={`${OPERATIONS_PAGE}/${row.id}`} onFocus={() => setChosen(row.id)} className="font-medium tabular-nums hover:underline">{row.number}</Link></td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{signed(row.amount)}</td>
                <td className="min-w-48 px-3 py-2">{row.content || (row.reversed ? t("reversalOf", { document: `${words(`kinds.${row.reversed.kind}` as never)} ${words("numberOfDate", { number: row.reversed.number, date: documentDateText(row.reversed.date) })}` }) : "")}</td>
                <td className="px-3 py-2">{row.legalEntityName}</td><td className="px-3 py-2">{row.comment}</td><td className="px-3 py-2">{row.authorName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {operations.length > shown && <div className="border-t p-3"><Button variant="outline" size="sm" onClick={() => setShown((before) => before + 200)}>{t("showMore")}</Button></div>}
    </section>
  )
}
