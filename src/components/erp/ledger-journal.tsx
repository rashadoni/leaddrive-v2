"use client"

/**
 * «Журнал проводок» (ERP card 028, rule D-7.11): the entries of every document in one list, «Найти…», «Отменить поиск». The
 * simple look, «Все записи подряд», tells them document by document in plain words (docs/mockups/erp-reports).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Search, X } from "lucide-react"
import { useContractWords } from "@/components/erp/document-entries"
import { Code, LedgerPage, Refused, Sum, useAccountName, Waiting } from "@/components/erp/ledger-parts"
import { Nothing } from "@/components/erp/ledger-simple"
import { ReportSheet } from "@/components/erp/report-frame"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { REPORTS_PAGE, useLedgerWords } from "@/components/erp/ledger-state"
import { SettingsPage } from "@/components/erp/settings-page"
import { BLOCK, KIND_PICTURE, LookSwitch, Picture, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BOOK_PAGES } from "@/lib/erp/documents"
import type { BookEntry } from "@/lib/erp/entries-store"
import type { JournalPage } from "@/lib/erp/journal-store"
import { aboutText, contentText, journalSheet } from "@/lib/erp/ledger-sheet"
import { dayText } from "@/lib/erp/report-sheet"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export interface JournalWork {
  /** What was looked for; "" — the whole list. */
  sought: string
  data: JournalPage | null
  names: ReadonlyMap<string, string>
  busy: boolean
  failed: string
  look: (search: string) => void
  more: () => void
}
export function useJournal(): JournalWork {
  const problemText = useErpProblem()
  const [sought, setSought] = useState("")
  const [data, setData] = useState<JournalPage | null>(null)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState("")
  /** The answer of an earlier search does not take the place of a later one. */
  const asks = useRef(0)
  const read = useCallback(async (search: string, after: JournalPage | null) => {
    const ask = ++asks.current
    setBusy(true)
    try {
      const query = new URLSearchParams({ ...(search ? { search } : {}), ...(after?.next ? { to: after.next } : {}) }).toString()
      const page = await erpRequest<JournalPage>(`/entries${query ? `?${query}` : ""}`)
      if (ask !== asks.current) return
      setData(after ? { ...page, entries: [...after.entries, ...page.entries], organizations: [...after.organizations, ...page.organizations.filter((one) => !after.organizations.some((other) => other.id === one.id))] } : page)
      setSought(search)
      setFailed("")
    } catch (error) {
      if (ask === asks.current) setFailed(problemText(error))
    } finally {
      if (ask === asks.current) setBusy(false)
    }
  }, [problemText])
  useEffect(() => { void read("", null) }, [read])
  return {
    sought, data, busy, failed, names: useMemo(() => new Map(data?.organizations.map((one) => [one.id, one.name])), [data]),
    look: useCallback((search: string) => void read(search.trim(), null), [read]), more: useCallback(() => void read(sought, data), [data, read, sought]),
  }
}

export function JournalSheetPage({ work, looks }: { work: JournalWork; looks?: ReactNode }) {
  const t = useTranslations("erpReports")
  const { words } = useLedgerWords()
  const [text, setText] = useState("")
  const { data, sought, busy } = work
  const sheet = useMemo(() => (data ? journalSheet(data.entries, work.names, words) : null), [data, words, work.names])
  return (
    <SettingsPage title={t("names.journal")} back={{ href: REPORTS_PAGE, label: t("allReports") }} actions={looks}>
      <form className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-4" onSubmit={(event) => { event.preventDefault(); work.look(text) }} data-testid="journal-find">
        <span className="relative w-80 max-w-full"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" aria-hidden /><Input value={text} onChange={(event) => setText(event.target.value)} placeholder={t("journal.find")} aria-label={t("journal.find")} maxLength={100} className="h-9 pl-9" data-testid="journal-search" /></span>
        <Button type="submit" disabled={busy || !text.trim()} data-testid="journal-look">{busy && sheet ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}{t("journal.find")}</Button>
        <Button type="button" variant="outline" disabled={!sought} onClick={() => { setText(""); work.look("") }} data-testid="journal-cancel">{t("journal.cancel")}</Button>
      </form>
      {work.failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert" data-testid="report-failed">{work.failed}</p>}
      {!sheet ? <p className="rounded-xl border border-dashed px-6 py-14 text-center text-sm text-muted-foreground">{t("journal.loading")}</p> : sheet.rows.length === 0
        ? <p className="rounded-xl border border-dashed px-6 py-14 text-center text-sm text-muted-foreground" data-testid="journal-nothing">{t(sought ? "journal.nothing" : "journal.empty")}</p>
        : <ReportSheet sheet={sheet} busy={busy} shown={sheet.rows.length} onMore={work.more} />}
      {data?.next && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">
          {data.soughtTo && t("journal.sought", { day: dayText(data.soughtTo) })}
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={work.more} data-testid="journal-more">{t(sought ? "journal.further" : "journal.more")}</Button>
        </div>
      )}
    </SettingsPage>
  )
}

/** The entries of one document stand together: its number, day and party over them. */
function JournalDocument({ entries, organization }: { entries: readonly BookEntry[]; organization: string }) {
  const t = useTranslations("erpWork.ledger")
  const papers = useTranslations("erpWork.entries.papers")
  const { words } = useLedgerWords()
  const nameOf = useAccountName()
  const contractOf = useContractWords()
  const { day } = useDays()
  const [first] = entries
  const { document, reversal } = first
  const party = entries.flatMap((one) => [...one.debit.about, ...one.credit.about]).find((one) => one.kind === "counterparties")?.text
  const manual = document.kind === "operation" && !reversal
  const did = manual ? entries.map((one) => one.content).find(Boolean) || papers("operation") : t(`did.${reversal ? "reversal" : document.kind as Exclude<typeof document.kind, "operation" | "stocktaking">}`)
  const side = (letter: "dt" | "ct", one: BookEntry["debit"]) => (
    <span className="min-w-0">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">{one.code ? <><Code>{t(letter)} {one.code}</Code><b title={one.name || undefined} className="min-w-0 break-words leading-snug">{nameOf(one.code, one.name)}</b></> : <b className="text-orange-800 dark:text-orange-300">{one.code === null ? t("noAccount") : t("emptySide")}</b>}</span>
      {(one.about.length > 0 || one.quantity) && <span className="mt-0.5 block break-words text-sm text-muted-foreground">{[...one.about.filter((about) => !about.document).map((about) => (about.kind === "contracts" ? contractOf(about.text) : aboutText(about, words))), one.quantity && `${plainQuantity(one.quantity).replace("-", "−")} ${one.unit}`.trim()].filter(Boolean).join(", ")}</span>}
    </span>
  )
  return (
    <section className={cn(BLOCK, "@container")} data-testid={`journal-${first.documentId}`}>
      <div className="mb-3 flex flex-wrap items-center gap-3.5">
        <Picture name={manual ? "manual" : KIND_PICTURE[document.kind]} size="sm" />
        <span className="min-w-0 flex-1 basis-52"><b className="block break-words text-[1.05rem] leading-snug first-letter:uppercase">{party && !manual ? `${party}: ${did}` : did}</b><span className="block text-sm text-muted-foreground">{[`${day(first.date)}, ${first.date.slice(11, 16)}`, `${reversal ? t("takenBack") : papers(document.kind)} ${document.number.replace("-", "\u2011")}`, organization].filter(Boolean).join(" · ")}</span></span>
        <Button asChild variant="outline" className="min-h-10"><Link href={`${BOOK_PAGES[document.kind]}/${first.documentId}`} data-testid={`journal-${first.documentId}-open`}>{t("openDocument")}</Link></Button>
      </div>
      <ul className="grid gap-2">
        {entries.map((one) => (
          <li key={one.n} className="grid items-center gap-x-4 gap-y-1.5 rounded-2xl bg-muted/60 p-3 @[44rem]:grid-cols-[1.5rem_minmax(0,1fr)_1.5rem_minmax(0,1fr)_minmax(0,11rem)_7.5rem]">
            <span className="font-bold text-muted-foreground @max-[44rem]:hidden">{one.n}</span>
            {side("dt", one.debit)}<ArrowLeft className="size-5 text-orange-600 @max-[44rem]:rotate-90" aria-label={t("arrow")} />{side("ct", one.credit)}
            <span className="break-words text-sm text-muted-foreground">{contentText(one.kind, one.content, document.kind, words)}</span>
            <b className="text-right text-lg font-extrabold @max-[44rem]:text-left"><Sum amount={one.amount} /></b>
          </li>
        ))}
      </ul>
    </section>
  )
}

function JournalSimple({ work, looks }: { work: JournalWork; looks?: ReactNode }) {
  const t = useTranslations("erpWork.ledger")
  const words = useTranslations("erpReports.journal")
  const [text, setText] = useState("")
  const { data, sought, busy } = work
  const documents = useMemo(() => {
    const parts = new Map<string, BookEntry[]>()
    for (const one of data?.entries ?? []) { const key = `${one.documentId}|${one.date}`; parts.set(key, [...(parts.get(key) ?? []), one]) }
    return [...parts.entries()]
  }, [data])
  const several = work.names.size > 1
  return (
    <LedgerPage picture="manual" title={t("titles.journal")} text={t("journalText")} guide="ledgerJournal" looks={looks} busy={busy && data !== null} testId="ledger-journal"
      controls={(
        <form className="flex flex-wrap items-center gap-3" onSubmit={(event) => { event.preventDefault(); work.look(text) }} data-testid="journal-find">
          <span className="relative min-w-0 flex-1 basis-72">
            <Search className="absolute left-3.5 top-3.5 size-5 text-muted-foreground" aria-hidden />
            <Input value={text} onChange={(event) => setText(event.target.value)} placeholder={t("journalFind")} aria-label={t("journalFind")} maxLength={100} className="h-12 rounded-xl pl-11 pr-12 text-base" data-testid="journal-search" />
            {(text || sought) && <button type="button" title={words("cancel")} onClick={() => { setText(""); if (sought) work.look("") }} data-testid="journal-cancel" className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-4" aria-hidden /><span className="sr-only">{words("cancel")}</span></button>}
          </span>
          <Button type="submit" variant="outline" className="min-h-12 px-5 text-base max-sm:w-full" disabled={busy || !text.trim()} data-testid="journal-look">{t("journalLook")}</Button>
          {sought && data && <span className="text-muted-foreground" data-testid="journal-found">{t("journalFound", { documents: documents.length, entries: data.entries.length })}</span>}
        </form>
      )}>
      {work.failed && <Refused text={work.failed} />}
      {!data ? !work.failed && <Waiting /> : documents.length === 0 ? <Nothing>{words(sought ? "nothing" : "empty")}</Nothing> : documents.map(([key, entries]) => <JournalDocument key={key} entries={entries} organization={several ? work.names.get(entries[0].legalEntityId) ?? "" : ""} />)}
      {data?.next && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-muted-foreground">
          {data.soughtTo && words("sought", { day: dayText(data.soughtTo) })}
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={work.more} data-testid="journal-more">{words(sought ? "further" : "more")}</Button>
        </div>
      )}
    </LedgerPage>
  )
}

export function JournalReportPage() {
  const [look, setLook] = useLook()
  const work = useJournal()
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  return look === "sheet" ? <JournalSheetPage work={work} looks={looks} /> : <JournalSimple work={work} looks={looks} />
}
