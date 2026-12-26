"use client"

/**
 * «Bank çıxarışı» (ERP card 034a; rules D-37a–D-37g; the owner's pictures docs/mockups/erp-statement): the bank's file is dropped here, the
 * program prepares the payments, and a person confirms them. The file is asked for once: when it does not say whose
 * account it is or which column is the sum, the question stands in the same place and the file waits.
 */
import { useRef, useState, type DragEvent, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { StatementSheet, StatementSteps } from "@/components/erp/bank-statement-lines"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO } from "@/components/erp/payment-parts"
import { accountingUpload, ErpError, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useStatement, type StatementWork } from "@/components/erp/statement-state"
import { Block, BLOCK, LookSwitch, Picture, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { shortAccount } from "@/lib/erp/bank-accounts"
import type { LoadedDays } from "@/lib/erp/statement-store"
import { cn } from "@/lib/utils"

const ACCEPT = ".xlsx,.csv,.txt,.sta,.mt940,.940,.stm,.dat"
type Role = "date" | "credit" | "debit" | "amount" | "counterparty" | "taxId" | "account" | "purpose" | "reference"
const ROLES: readonly Role[] = ["date", "credit", "debit", "amount", "counterparty", "taxId", "account", "purpose", "reference"]
type Columns = Partial<Record<Role, number>>
interface Shape { header: string[]; sample: string[][]; guess: Columns }
type Loaded = { kind: "account" } | { kind: "columns"; shape: Shape; bankAccountId: string } | { kind: "imported"; statementId: string; lines: number; added: number }

export function BankStatementPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.statement")
  const guide = useScreenGuide("statement")
  const [look, setLook] = useLook()
  const [organization] = useLegalEntityFilter()
  const query = useSearchParams()
  const work = useStatement(organization)
  const [adding, setAdding] = useState(query?.get("new") === "1")
  const [loaded, setLoaded] = useState<{ lines: number; added: number } | null>(null)
  const { data } = work
  const upload = adding || !data?.statement
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="bank-statement">
      <Link href="/accounting/bank" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="bank" from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1>
          <p className="max-w-3xl text-muted-foreground">{!upload && data?.statement ? `${data.statement.bankName}, ${shortAccount(data.statement.accountNumber)}` : t("text")}</p>
          <GuideButton guide={guide} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data && !upload && data.mayWrite && <Button variant="outline" className="min-h-10 rounded-full" onClick={() => { setLoaded(null); setAdding(true) }} data-testid="statement-more">{t("another")}</Button>}
          {data && adding && data.statement && <Button variant="ghost" className={cn("min-h-10", GO)} onClick={() => setAdding(false)} data-testid="statement-back">{t("toLines")}</Button>}
          {look && !upload && <LookSwitch look={look} onChange={setLook} />}
          {filter}
        </div>
      </section>
      <GuidePanel guide={guide} />
      {work.failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="statement-failed">{work.failed}</p>}
      {!data ? !work.failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>
        : upload ? <Upload work={work} onDone={(done) => { setLoaded({ lines: done.lines, added: done.added }); setAdding(false); work.open(done.statementId) }} />
        : <>
          {loaded && <p className="rounded-2xl bg-emerald-600/12 px-4 py-3 font-semibold text-emerald-900 dark:text-emerald-200" role="status" data-testid="statement-loaded">{loaded.added ? t("loaded", { lines: loaded.lines, added: loaded.added }) : t("loadedBefore")}</p>}
          {look === "sheet" ? <StatementSheet work={work} /> : <StatementSteps work={work} />}
        </>}
    </div>
  )
}

function Upload({ work, onDone }: { work: StatementWork; onDone: (done: { statementId: string; lines: number; added: number }) => void }) {
  const t = useTranslations("erpWork.statement")
  const problemText = useErpProblem()
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [account, setAccount] = useState("")
  const [asks, setAsks] = useState<"account" | "columns" | null>(null)
  const [shape, setShape] = useState<Shape | null>(null)
  const [columns, setColumns] = useState<Columns>({})
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [problem, setProblem] = useState("")
  const accounts = work.data?.accounts ?? []

  const send = async (sent: File, more: { account?: string; columns?: Columns } = {}) => {
    const form = new FormData()
    form.set("file", sent)
    if (more.account) form.set("account", more.account)
    if (more.columns) form.set("columns", JSON.stringify(more.columns))
    setBusy(true)
    setProblem("")
    try {
      const done = await accountingUpload<Loaded>("/statements", form)
      if (done.kind === "imported") { onDone(done); return }
      setFile(sent)
      setAsks(done.kind)
      if (done.kind === "columns") { setShape(done.shape); setColumns(done.shape.guess); setAccount(done.bankAccountId) }
    } catch (error) {
      setAsks(null)
      const code = error instanceof ErpError ? error.code : ""
      const named = code === "STATEMENT_OTHER_ACCOUNT" && error instanceof ErpError && typeof error.more.account === "string" ? error.more.account : ""
      setProblem(named ? t("otherAccount", { account: named }) : code && t.has(`problems.${code}` as never) ? t(`problems.${code}` as never) : problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const take = (files: FileList | null) => { const one = files?.[0]; if (one) void send(one) }
  const drop = (event: DragEvent) => { event.preventDefault(); setOver(false); if (!busy) take(event.dataTransfer.files) }
  const enough = columns.date !== undefined && (columns.amount !== undefined || columns.credit !== undefined || columns.debit !== undefined)

  if (!accounts.length) {
    return (
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid="statement-no-accounts">
        <Picture name="bank" from="accounting" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold leading-tight">{t("noAccounts")}</h2><p className="text-muted-foreground">{t("noAccountsText")}</p></div>
        <Button asChild className="min-h-11 px-6 max-sm:w-full"><Link href="/accounting/settings/money">{t("addAccount")}</Link></Button>
      </section>
    )
  }
  return (
    <div className="grid gap-4 @[60rem]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <Block className="flex flex-col">
        {asks === "account" && file ? (
          <div data-testid="statement-ask-account">
            <h2 className="text-xl font-bold leading-tight">{t("whichAccount")}</h2><p className="mb-4 mt-1 text-muted-foreground">{t("whichAccountText", { file: file.name })}</p>
            <div className="grid gap-2.5 @[34rem]:grid-cols-2">{accounts.map((one) => (
              <button key={one.id} type="button" disabled={busy} onClick={() => { setAccount(one.id); void send(file, { account: one.id }) }} data-testid={`statement-account-${one.id}`} className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Picture name="bank" from="accounting" size="sm" /><span className="min-w-0"><b className="block break-words leading-snug">{one.bankName}</b><span className="block text-sm text-muted-foreground">{shortAccount(one.accountNumber)}</span></span>
              </button>
            ))}</div>
          </div>
        ) : asks === "columns" && file && shape ? (
          <div data-testid="statement-ask-columns">
            <h2 className="text-xl font-bold leading-tight">{t("whichColumns")}</h2><p className="mb-4 mt-1 text-muted-foreground">{t("whichColumnsText")}</p>
            <ul className="divide-y rounded-2xl bg-muted/60 px-3.5">{shape.header.map((cell, index) => {
              const name = cell || `№ ${index + 1}`
              const samples = shape.sample.map((row) => row[index]).filter(Boolean).slice(0, 2).join(" · ")
              return (
                <li key={index} className="grid gap-2 py-2.5 @[40rem]:grid-cols-[minmax(0,1fr)_14rem] @[40rem]:items-center">
                  <span className="min-w-0"><b className="block break-words leading-snug">{name}</b><span className="block truncate text-sm text-muted-foreground">{samples || "—"}</span></span>
                  <select aria-label={name} value={ROLES.find((role) => columns[role] === index) ?? ""} data-testid={`statement-column-${index}`} className="min-h-10 rounded-xl border bg-card px-3 text-sm"
                    onChange={(event) => { const role = event.target.value as Role | ""; setProblem(""); setColumns((now) => ({ ...Object.fromEntries(Object.entries(now).filter(([key, at]) => at !== index && key !== role)), ...(role ? { [role]: index } : {}) })) }}>
                    <option value="">{t("columns.none")}</option>{ROLES.map((role) => <option key={role} value={role}>{t(`columns.${role}`)}</option>)}
                  </select>
                </li>
              )
            })}</ul>
            <Button className="mt-4 min-h-11 rounded-full px-7" disabled={busy} onClick={() => { if (enough) void send(file, { account, columns }); else setProblem(t("columnsNeed")) }} data-testid="statement-read">{busy && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}{t("readFile")}</Button>
          </div>
        ) : (
          <>
            <div onDragOver={(event) => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop} data-testid="statement-drop"
              className={cn("grid min-h-72 flex-1 place-items-center rounded-2xl border-2 border-dashed p-6 text-center transition-colors", over ? "border-primary bg-primary/10" : "border-primary/50 bg-primary/5")}>
              <div>
                <span className="mx-auto mb-4 block w-fit"><Picture name="in" from="accounting" size="lg" /></span>
                <b className="block text-xl">{t(busy ? "reading" : "dropHere")}</b><p className="mb-5 mt-1 text-muted-foreground">{t("formats")}</p>
                <Button className="min-h-11 rounded-full px-7" disabled={busy || !work.data?.mayWrite} onClick={() => picker.current?.click()} data-testid="statement-choose">{busy && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}{t("choose")}</Button>
                <input ref={picker} type="file" accept={ACCEPT} hidden data-testid="statement-file" onChange={(event) => { take(event.target.files); event.target.value = "" }} />
              </div>
            </div>
            <p className="mt-3.5 text-sm text-muted-foreground">{t("knowsAccount")}</p>
          </>
        )}
        {problem && <div className="mt-3"><FieldProblem text={problem} testId="statement-problem" /></div>}
        {asks && <Button variant="ghost" className={cn("mt-2 min-h-10 self-start px-0", GO)} onClick={() => { setAsks(null); setFile(null); setProblem("") }} data-testid="statement-other-file">{t("otherFile")}</Button>}
      </Block>
      <div className="grid content-start gap-4">
        <Block title={t("whereFile")}>
          <ol className="grid gap-3">{(["one", "two", "three"] as const).map((one, index) => <li key={one} className="flex items-center gap-3"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 font-bold text-orange-800 dark:text-orange-300" aria-hidden>{index + 1}</span><span className="leading-snug">{t(`where.${one}`)}</span></li>)}</ol>
        </Block>
        <Block title={t("alreadyLoaded")} testId="statement-days"><Days accounts={accounts} today={(work.data?.now ?? "").slice(0, 10)} /></Block>
      </div>
    </div>
  )
}

const DAYS = 8
/** The last days of each account: which of them the bank has already told about. */
function Days({ accounts, today }: { accounts: readonly LoadedDays[]; today: string }) {
  const t = useTranslations("erpWork.statement")
  const days = Array.from({ length: DAYS }, (_, back) => new Date(Date.parse(`${today}T00:00:00Z`) - (DAYS - 1 - back) * 86_400_000))
  return (
    <>
      {accounts.map((one) => (
        <div key={one.id} className="py-2 not-last:border-b">
          <div className="mb-2 flex flex-wrap justify-between gap-x-3"><b className="min-w-0 break-words">{one.bankName}</b><span className="text-sm text-muted-foreground">{shortAccount(one.accountNumber)}</span></div>
          <div className="grid grid-cols-8 gap-1.5">{days.map((date) => {
            const day = date.toISOString().slice(0, 10), rest = [0, 6].includes(date.getUTCDay())
            const how = one.days.includes(day) ? "loaded" : rest ? "rest" : "waits"
            return <span key={day} title={t(`days.${how}`)} data-day={day} data-how={how} className={cn("grid h-9 place-items-center rounded-lg text-sm font-semibold tabular-nums", { loaded: "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300", waits: "border-2 border-primary text-orange-800 dark:text-orange-300", rest: "bg-muted text-muted-foreground" }[how])}>{date.getUTCDate()}<span className="sr-only">: {t(`days.${how}`)}</span></span>
          })}</div>
        </div>
      ))}
      <p className="mt-2 text-sm text-muted-foreground">{t("daysMean")}</p>
    </>
  )
}
