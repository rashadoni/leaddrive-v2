"use client"

/**
 * «Finance → Bank» (owner 2026-12-15, «Да, начни» to the bank statement). The bank's file goes in; the money on each
 * account is what the bank says; every movement is found to be the payment of an invoice or a bill, a payment already
 * recorded, or named — and the person confirms it. Nothing is decided by itself.
 */
import { usePageJob } from "@/lib/client/page-job"
import { useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDownLeft, ArrowUpRight, Check, FileText, Landmark, RotateCcw, Search, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem } from "@/components/contracts/field-problem"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { formatDate } from "@/lib/format-date"
import {
  FinanceApiError, useBank, useBankLineChoices, useConfirmSureLines, useDecideBankLine, useDeleteStatement, useExpenses, useFinanceAccess,
  useUndoBankLine, useUploadStatement,
} from "@/lib/finance/hooks"
import type { BankCandidate, BankColumnRole, BankData, BankDecision, BankLine, BankTableShape } from "@/lib/finance/types"
import { BankAccountsManager } from "./bank-accounts"
import { BankExpenses } from "./bank-expenses"
import { getCurrencySymbol } from "@/lib/currency"

const OTHER_OUT = ["fee", "salary", "tax", "transfer", "expense"] as const
const OTHER_IN = ["income", "refund", "transfer"] as const
const ROLES: BankColumnRole[] = ["date", "credit", "debit", "amount", "counterparty", "taxId", "account", "purpose", "reference"]
const ACCEPT = ".xlsx,.csv,.txt,.sta,.mt940,.940"

/** To the cent, unlike the rest of «Finance»: a statement is checked against the bank's own figures, and «498» for 497.50 would not match. */
function exact(amount: number, currency: string): string {
  return `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${getCurrencySymbol(currency)}`
}

function useRefusal() {
  const t = useTranslations("finance.bank")
  return (error: unknown) => {
    const code = error instanceof FinanceApiError ? error.code : undefined
    return code && t.has(`refused.${code}`) ? t(`refused.${code}`) : t("refused.other")
  }
}

export function BankDashboard() {
  const t = useTranslations("finance.bank")
  const locale = useLocale()
  const { canWrite, canDelete } = useFinanceAccess()
  const [view, setView] = useState<"todo" | "done">("todo")
  const [account, setAccount] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  // «Upload a bank statement» — one of Da Vinci's jobs on the page — is this screen's own window.
  usePageJob("bank-statement", canWrite, () => setUploading(true))
  const [accountsOpen, setAccountsOpen] = useState(false)
  const { data, isLoading } = useBank(view, account)
  const confirmSure = useConfirmSureLines()
  const refusal = useRefusal()
  // Which half is open lives in the address: Monday's letter leads straight to the expenses.
  const expensesOpen = useSearchParams()?.get("look") === "expenses"
  const toLook = useExpenses().data?.findings.filter((one) => !one.answer).length ?? 0
  const look = (expenses: boolean) => {
    const query = new URLSearchParams(window.location.search)
    if (expenses) query.set("look", "expenses"); else query.delete("look")
    window.history.pushState(null, "", `${window.location.pathname}?${query}`)
  }

  if (isLoading || !data) return <div className="p-8 text-center text-muted-foreground">{t("loading")}</div>

  const sure = data.lines.filter((line) => line.sure)
  const waiting = data.accounts.reduce((total, row) => total + row.waiting, 0)

  if (data.accounts.length === 0) {
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="space-y-2 p-6">
            <p className="flex items-center gap-2 text-base font-semibold"><Landmark className="h-5 w-5 text-primary" /> {t("noAccountsTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("noAccountsText")}</p>
          </CardContent>
        </Card>
        <BankAccountsManager />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t("title")}</h2>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setAccountsOpen((open) => !open)}>{t("manageAccounts")}</Button>
          {canWrite && <Button size="sm" onClick={() => setUploading(true)}><Upload className="mr-1.5 h-4 w-4" /> {t("upload")}</Button>}
        </div>
      </div>

      {accountsOpen && <BankAccountsManager />}

      <div role="tablist" aria-label={t("title")} className="inline-flex max-w-full gap-1 rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:flex dark:bg-muted">
        {[false, true].map((expenses) => (
          <button key={String(expenses)} type="button" role="tab" data-crm-color-role="toggle" data-testid={expenses ? "look-expenses" : "look-lines"} aria-selected={expensesOpen === expenses} onClick={() => look(expenses)} className={`flex min-h-10 flex-auto items-center justify-center gap-2 rounded-[10px] px-4 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${expensesOpen === expenses ? "bg-card text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground"}`}>
            {expenses ? t("lookExpenses") : t("lookLines")}
            {expenses && toLook > 0 && <span className="rounded-full bg-[#b23c05] px-2 py-0.5 text-xs tabular-nums text-white">{toLook}</span>}
          </button>
        ))}
      </div>

      {expensesOpen ? <BankExpenses /> : <>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="bank-accounts">
        {data.accounts.map((row) => {
          const chosen = account === row.id
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => setAccount(chosen ? null : row.id)}
              aria-pressed={chosen}
              className={`rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/50 ${chosen ? "border-primary ring-1 ring-primary/30" : "border-border"}`}
            >
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                <span className="truncate">{row.accountName}</span>
                {row.waiting > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{t("waiting", { count: row.waiting })}</span>}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{row.bankName}{row.accountNumber ? ` · ${row.accountNumber}` : ""}</span>
              {row.balance === null ? (
                <span className="mt-3 block text-sm text-muted-foreground">{t("balanceUnknown")}</span>
              ) : (
                <>
                  <span className="mt-3 block text-2xl font-semibold tabular-nums">{exact(row.balance, row.currency)}</span>
                  <span className="block text-xs text-muted-foreground">{t("balanceOn", { day: formatDate(row.balanceOn!, locale, { timeZone: "UTC" }) })}</span>
                </>
              )}
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
        <div className="flex gap-1" role="tablist">
          {(["todo", "done"] as const).map((one) => (
            <button
              key={one}
              type="button"
              role="tab"
              aria-selected={view === one}
              onClick={() => setView(one)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${view === one ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {one === "todo" ? t("tabTodo", { count: waiting }) : t("tabDone")}
            </button>
          ))}
        </div>
      </div>

      {view === "todo" && canWrite && sure.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/30" data-testid="bank-sure">
          <p className="text-sm text-emerald-900 dark:text-emerald-200">{t("sureText", { count: sure.length })}</p>
          <Button
            size="sm"
            disabled={confirmSure.isPending}
            onClick={() => confirmSure.mutate(sure.map((line) => line.id), {
              onSuccess: (result) => toast.success(t("sureDone", { count: result.done })),
              onError: (error) => toast.error(refusal(error)),
            })}
          >
            <Check className="mr-1.5 h-4 w-4" /> {t("sureButton", { count: sure.length })}
          </Button>
        </div>
      )}

      {data.lines.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">{view === "todo" ? (data.statements.length === 0 ? t("emptyFirst") : t("emptyTodo")) : t("emptyDone")}</CardContent></Card>
      ) : (
        <ul className="space-y-2" data-testid="bank-lines">
          {data.lines.map((line) => <BankLineRow key={line.id} line={line} canWrite={canWrite} canUndo={canDelete} />)}
        </ul>
      )}

      <Statements data={data} canDelete={canDelete} />
      </>}

      {uploading && <UploadDialog accounts={data.accounts} preferred={account} onClose={() => setUploading(false)} />}
    </div>
  )
}

function Amount({ line }: { line: BankLine }) {
  const incoming = line.direction === "in"
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-base font-semibold tabular-nums ${incoming ? "text-emerald-700 dark:text-emerald-400" : "text-foreground"}`}>
      {incoming ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4 text-muted-foreground" />}
      {incoming ? "+" : "−"}{exact(line.amount, line.currency)}
    </span>
  )
}

function useCandidateText() {
  const t = useTranslations("finance.bank")
  const locale = useLocale()
  return (candidate: BankCandidate) => {
    const sum = exact(candidate.amount, candidate.currency)
    const party = candidate.party ? `, ${candidate.party}` : ""
    switch (candidate.kind) {
      case "invoice": return t("candidate.invoice", { number: candidate.number ?? "", party, sum })
      case "bill": return t("candidate.bill", { number: candidate.number ?? "", party, sum })
      case "order": return t("candidate.order", { number: candidate.number ?? "", party, sum })
      default: return t(`candidate.${candidate.kind}`, { number: candidate.number ?? "", party, sum, day: candidate.day ? formatDate(candidate.day, locale, { timeZone: "UTC" }) : "" })
    }
  }
}

function BankLineRow({ line, canWrite, canUndo }: { line: BankLine; canWrite: boolean; canUndo: boolean }) {
  const t = useTranslations("finance.bank")
  const locale = useLocale()
  const decide = useDecideBankLine()
  const undo = useUndoBankLine()
  const refusal = useRefusal()
  const describe = useCandidateText()
  const [otherOpen, setOtherOpen] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const best = line.suggestions[0]
  const busy = decide.isPending || undo.isPending

  const send = (decision: BankDecision, done: string) => {
    setProblem(null)
    decide.mutate({ lineId: line.id, decision }, {
      onSuccess: () => toast.success(done),
      onError: (error) => setProblem(refusal(error)),
    })
  }

  return (
    <li className="rounded-xl border border-border bg-card p-4" data-testid="bank-line">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
        <span className="order-1 w-24 shrink-0 pt-0.5 text-sm text-muted-foreground">{formatDate(line.bookedAt, locale, { timeZone: "UTC" })}</span>
        <div className="order-3 min-w-0 basis-full sm:order-2 sm:flex-1 sm:basis-0">
          <p className="truncate text-sm font-medium">{line.counterpartyName || (line.direction === "in" ? t("unknownPayer") : t("unknownPayee"))}</p>
          {line.purpose && <p className="line-clamp-2 text-sm text-muted-foreground">{line.purpose}</p>}
          {(line.counterpartyTaxId || line.counterpartyAccount) && (
            <p className="truncate text-xs text-muted-foreground">{[line.counterpartyTaxId && `VÖEN ${line.counterpartyTaxId}`, line.counterpartyAccount].filter(Boolean).join(" · ")}</p>
          )}
        </div>
        <span className="order-2 ml-auto sm:order-3"><Amount line={line} /></span>
      </div>

      {line.status === "new" ? (
        canWrite && (
          <div className="mt-3 space-y-2 border-t border-border pt-3">
            {best ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm">
                  <span className="text-muted-foreground">{t(best.kind === "invoicePayment" || best.kind === "billPayment" || best.kind === "executedOrder" ? "alreadyRecorded" : "looksLike")} </span>
                  <span className="font-medium">{describe(best.candidate)}</span>
                </span>
                <span className="flex flex-wrap gap-1">
                  {best.reasons.map((reason) => <span key={reason} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t(`reason.${reason}`)}</span>)}
                </span>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("nothingFound")}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {best && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => send({ kind: best.kind, id: best.id }, t("doneMatched"))}>
                  <Check className="mr-1 h-3.5 w-3.5" /> {t("confirm")}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setChoosing(true)}>
                <Search className="mr-1 h-3.5 w-3.5" /> {line.direction === "in" ? t("chooseInvoice") : t("chooseBill")}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-expanded={otherOpen} onClick={() => setOtherOpen((open) => !open)}>{t("other")}</Button>
            </div>
            {otherOpen && (
              <div className="flex flex-wrap gap-1.5" data-testid="bank-other">
                {(line.direction === "in" ? OTHER_IN : OTHER_OUT).map((category) => (
                  <Button key={category} size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => send({ kind: "other", category }, t("doneOther", { what: t(`categories.${category}`) }))}>
                    {t(`categories.${category}`)}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy} onClick={() => send({ kind: "ignore" }, t("doneIgnored"))}>{t("ignore")}</Button>
              </div>
            )}
            {problem && <FieldProblem text={problem} testId="bank-line-problem" />}
          </div>
        )
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-sm text-muted-foreground" data-testid="bank-line-outcome">
            {line.status === "ignored" ? t("outcome.ignored") : line.outcome === "other" ? t("doneOther", { what: t(`categories.${line.category}`) }) : t(`outcome.${line.outcome}`, { number: line.decidedWith ?? "" })}
          </span>
          {canUndo && (
            <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy} onClick={() => {
              if (!confirm(line.outcome === "invoice_payment" || line.outcome === "bill_payment" || line.outcome === "order" ? t("undoAskPayment") : t("undoAsk"))) return
              undo.mutate(line.id, { onSuccess: () => toast.success(t("undone")), onError: (error) => toast.error(refusal(error)) })
            }}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" /> {t("undo")}
            </Button>
          )}
        </div>
      )}

      {choosing && (
        <ChooseDialog
          line={line}
          onClose={() => setChoosing(false)}
          onChoose={(candidate) => {
            setChoosing(false)
            send({ kind: candidate.kind, id: candidate.id }, t("doneMatched"))
          }}
        />
      )}
    </li>
  )
}

function ChooseDialog({ line, onClose, onChoose }: { line: BankLine; onClose: () => void; onChoose: (candidate: BankCandidate) => void }) {
  const t = useTranslations("finance.bank")
  const describe = useCandidateText()
  const { data: choices, isLoading } = useBankLineChoices(line.id)
  const [query, setQuery] = useState("")
  const shown = useMemo(() => {
    const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
    return (choices ?? []).filter((candidate) => {
      const text = `${candidate.number ?? ""} ${candidate.party ?? ""} ${candidate.amount}`.toLocaleLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [choices, query])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }} widthClassName="max-w-[40rem]" maxHeightClassName="max-h-[85vh]">
      <DialogHeader><DialogTitle>{line.direction === "in" ? t("chooseInvoice") : t("chooseBill")}</DialogTitle></DialogHeader>
      <DialogContent>
        <p className="mb-3 text-sm text-muted-foreground">{t("chooseFor", { sum: exact(line.amount, line.currency), who: line.counterpartyName ?? "—" })}</p>
        <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("chooseSearch")} aria-label={t("chooseSearch")} />
        <ul className="mt-3 divide-y divide-border rounded-md border border-border" data-testid="bank-choices">
          {isLoading && <li className="p-3 text-sm text-muted-foreground">{t("loading")}</li>}
          {!isLoading && shown.length === 0 && <li className="p-3 text-sm text-muted-foreground">{t("chooseNone")}</li>}
          {shown.map((candidate) => (
            <li key={`${candidate.kind}:${candidate.id}`}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => onChoose(candidate)}>{describe(candidate)}</button>
            </li>
          ))}
        </ul>
      </DialogContent>
      <DialogFooter><Button variant="outline" onClick={onClose}>{t("cancel")}</Button></DialogFooter>
    </Dialog>
  )
}

function Statements({ data, canDelete }: { data: BankData; canDelete: boolean }) {
  const t = useTranslations("finance.bank")
  const locale = useLocale()
  const remove = useDeleteStatement()
  const refusal = useRefusal()
  if (data.statements.length === 0) return null
  const day = (value: string | null) => (value ? formatDate(value, locale, { timeZone: "UTC" }) : "—")
  return (
    <section aria-label={t("statements")}>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("statements")}</h3>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card text-sm" data-testid="bank-statements">
        {data.statements.map((statement) => (
          <li key={statement.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{statement.fileName}</span>
            <span className="text-muted-foreground">{day(statement.periodFrom)} – {day(statement.periodTo)}</span>
            <span className="text-muted-foreground">{t("statementLines", { count: statement.lineCount, added: statement.addedCount })}</span>
            {canDelete && statement.deletable && (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-red-600" disabled={remove.isPending} onClick={() => {
                if (!confirm(t("statementDeleteAsk", { name: statement.fileName }))) return
                remove.mutate(statement.id, { onSuccess: () => toast.success(t("statementDeleted")), onError: (error) => toast.error(refusal(error)) })
              }}>
                <Trash2 className="mr-1 h-3.5 w-3.5" /> {t("statementDelete")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function UploadDialog({ accounts, preferred, onClose }: { accounts: BankData["accounts"]; preferred: string | null; onClose: () => void }) {
  const t = useTranslations("finance.bank")
  const locale = useLocale()
  const upload = useUploadStatement()
  const refusal = useRefusal()
  const picker = useRef<HTMLInputElement>(null)
  const [accountId, setAccountId] = useState(preferred ?? accounts[0]?.id ?? "")
  const [file, setFile] = useState<File | null>(null)
  const [shape, setShape] = useState<BankTableShape | null>(null)
  const [columns, setColumns] = useState<Partial<Record<BankColumnRole, number>>>({})
  const [problem, setProblem] = useState<string | null>(null)

  const send = (withColumns?: Partial<Record<BankColumnRole, number>>) => {
    if (!file) { setProblem(t("needFile")); return }
    setProblem(null)
    upload.mutate({ bankAccountId: accountId, file, columns: withColumns }, {
      onSuccess: (result) => {
        if (result.kind === "columns") {
          setShape(result.shape)
          setColumns(result.shape.guess)
          return
        }
        const balance = result.closingBalance === null ? "" : ` ${t("uploadedBalance", { sum: exact(Number(result.closingBalance), accounts.find((one) => one.id === accountId)?.currency ?? ""), day: result.periodTo ? formatDate(result.periodTo, locale, { timeZone: "UTC" }) : "" })}`
        toast.success(`${t("uploaded", { count: result.lines, added: result.added })}${balance}`)
        onClose()
      },
      onError: (error) => setProblem(refusal(error)),
    })
  }

  const roleOf = (index: number) => (Object.entries(columns).find(([, at]) => at === index)?.[0] as BankColumnRole | undefined) ?? ""
  const setRole = (index: number, role: string) => {
    setColumns((now) => {
      const next = Object.fromEntries(Object.entries(now).filter(([key, at]) => at !== index && key !== role)) as Partial<Record<BankColumnRole, number>>
      if (role) next[role as BankColumnRole] = index
      return next
    })
  }
  const enough = columns.date !== undefined && (columns.amount !== undefined || columns.credit !== undefined || columns.debit !== undefined)

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !upload.isPending) onClose() }} widthClassName={shape ? "max-w-[44rem]" : "max-w-[32rem]"} maxHeightClassName="max-h-[90vh]">
      <DialogHeader><DialogTitle>{shape ? t("columnsTitle") : t("upload")}</DialogTitle></DialogHeader>
      <DialogContent>
        {!shape ? (
          <div className="grid gap-4">
            <div>
              <Label htmlFor="statement-account">{t("account")}</Label>
              <Select id="statement-account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((row) => <option key={row.id} value={row.id}>{row.accountName} · {row.currency}</option>)}
              </Select>
            </div>
            <div>
              <Label>{t("file")}</Label>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()}><Upload className="mr-1.5 h-3.5 w-3.5" /> {t("chooseFile")}</Button>
                <span className="min-w-0 truncate text-sm">{file?.name ?? t("noFile")}</span>
              </div>
              <input ref={picker} type="file" hidden accept={ACCEPT} data-testid="statement-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setProblem(null); e.target.value = "" }} />
              <p className="mt-2 text-xs text-muted-foreground">{t("fileHint")}</p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("columnsText")}</p>
            <ul className="divide-y divide-border rounded-md border border-border" data-testid="statement-columns">
              {shape.header.map((cell, index) => {
                const name = cell || `#${index + 1}`
                const samples = shape.sample.map((row) => row[index]).filter((value): value is string => Boolean(value)).slice(0, 3)
                return (
                  <li key={index} className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{name}</p>
                      <p className="truncate text-xs text-muted-foreground">{samples.length > 0 ? samples.join(" · ") : "—"}</p>
                    </div>
                    <Select aria-label={t("columnFor", { name })} className="h-9 text-sm" value={roleOf(index)} onChange={(e) => { setRole(index, e.target.value); setProblem(null) }}>
                      <option value="">{t("role.none")}</option>
                      {ROLES.map((role) => <option key={role} value={role}>{t(`role.${role}`)}</option>)}
                    </Select>
                  </li>
                )
              })}
            </ul>
            {problem !== t("columnsNeed") && <p className="text-xs text-muted-foreground">{t("columnsNeed")}</p>}
          </div>
        )}
        {problem && <div className="mt-3"><FieldProblem text={problem} testId="statement-problem" /></div>}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={upload.isPending}>{t("cancel")}</Button>
        <Button onClick={() => {
          if (shape && !enough) { setProblem(t("columnsNeed")); return }
          send(shape ? columns : undefined)
        }} disabled={upload.isPending}>
          {upload.isPending ? t("reading") : shape ? t("readWithColumns") : t("read")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
