"use client"

/**
 * An approved month for the bookkeeping (owner 2026-12-27, mock-up docs/mockups/payroll-to-accounting — «оба»): what each
 * unit does is asked once, then the three sums, «Mühasibata yaz» where the company keeps its books here, the lines, and the Excel
 * file for 1C or another program. The accounts of the file are the accountant's to change.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Notice } from "@/components/mtm/attendance-document-parts"
import { PAYROLL_API as API } from "@/components/mtm/attendance-payroll-slip"
import { PayrollOwnBooks } from "@/components/mtm/attendance-payroll-own-books"
import { usePayslipWords } from "@/components/mtm/payslip-words"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { ACCOUNT_KEYS, ACCOUNT_NAMES, DEFAULT_ACCOUNTS, isAccount, UNIT_KINDS, type AccountKey, type UnitKind } from "@/lib/mtm/payroll-books"
import type { PayrollBooksView } from "@/lib/mtm/payroll-books-store"
import { cn } from "@/lib/utils"

const ROUND = "min-h-12 rounded-full px-6 text-[15px]", LINK = "min-h-11 text-left font-semibold underline underline-offset-4"
const PICTURES: Record<UnitKind, string> = { sales: "modules/sales", making: "modules/manufacturing", office: "kabinet/team" }

export function PayrollBooks({ month }: { month: string }) {
  const t = useTranslations("payrollBooks"), words = usePayslipWords()
  const [view, setView] = useState<PayrollBooksView | null>(null), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false), [lines, setLines] = useState(false), [names, setNames] = useState(false), [again, setAgain] = useState<string[] | null>(null)
  const [draft, setDraft] = useState<Record<AccountKey, string> | null>(null), /** null — not known yet: the file waits, or it would jump away. */ [ownBooks, setOwnBooks] = useState<boolean | null>(null), [file, setFile] = useState(false)
  const load = useCallback(async () => {
    const answer = await askJson(`${API}/books?month=${month}`)
    if (answer.ok) { setView(answer.data as PayrollBooksView); setFailed(false) } else setFailed(true)
  }, [month])
  useEffect(() => { void load() }, [load])
  const save = async (body: unknown) => { setBusy(true); const answer = await askJson(`${API}/books`, "PUT", body); if (answer.ok) await load(); else setFailed(true); setBusy(false); return answer.ok }

  if (!view) return failed ? <Notice tone="error" testId="books-failed">{t("failed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice> : <p role="status" className="text-muted-foreground">{t("loading")}</p>
  const unitName = (unit: string | null) => unit || t("noUnit"), asked = again?.[0] ?? view.units.find((one) => one.kind === null)?.unit, waiting = again ? again.length : view.units.filter((one) => one.kind === null).length
  const problem = failed ? <div className="mt-3"><Notice tone="error">{t("notSaved")}</Notice></div> : null
  if (asked !== undefined) return <div data-testid="books-ask"><p className="text-sm text-muted-foreground">{t("left", { count: waiting })}</p><h3 className="mt-0.5 text-lg font-bold leading-snug">{t("ask", { unit: unitName(asked) })}</h3><p className="mt-1 max-w-prose text-muted-foreground">{t("askAbout")}</p>
    <div className="mt-4 grid gap-2.5 @[34rem]:grid-cols-3">{UNIT_KINDS.map((kind) => <button key={kind} type="button" disabled={busy} data-testid={`books-kind-${kind}`} aria-pressed={view.units.find((one) => one.unit === asked)?.kind === kind}
      onClick={() => void save({ units: { [asked]: kind } }).then((ok) => { if (ok && again) setAgain(again.length > 1 ? again.slice(1) : null) })} className="flex min-h-20 items-center gap-3.5 rounded-2xl border-2 border-border bg-card p-4 text-left hover:border-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 aria-pressed:border-orange-600">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/icons/${PICTURES[kind]}.svg`} alt="" className="h-10 w-10 shrink-0" /><span className="min-w-0"><b className="block leading-tight">{t(`kind.${kind}`)}</b><span className="mt-0.5 block text-sm text-muted-foreground">{t(`expense.${kind}`)}</span></span></button>)}</div>{problem}</div>

  const book = view.book!, wrong = draft ? ACCOUNT_KEYS.filter((key) => draft[key].trim() !== "" && !isAccount(draft[key].trim())) : []
  return <div data-testid="books-ready">
    {book.totals.map((one) => <div key={one.currency} className="grid gap-2.5 @[40rem]:grid-cols-3" data-testid="books-totals">{([["expense", one.expense], ["people", one.people], ["state", one.state]] as const).map(([key, cents]) => <div key={key} className="rounded-2xl bg-muted/60 px-4 py-3"><b className="block text-xl font-extrabold tabular-nums">{words.money(cents, one.currency)}</b><span className="text-sm text-muted-foreground">{t(`totals.${key}`)}</span></div>)}</div>)}
    {book.companyUnknown ? <div className="mt-3"><Notice tone="warn" testId="books-unknown">{t("companyUnknown", { count: book.companyUnknown })}</Notice></div> : null}
    <PayrollOwnBooks month={month} version={JSON.stringify(view.units)} onKnown={setOwnBooks} />
    {ownBooks ? <div className="mt-3 flex flex-wrap gap-x-6"><button type="button" className={LINK} data-testid="books-units-again" onClick={() => setAgain(view.units.map((one) => one.unit))}>{t("unitsAgain")}</button>
      <button type="button" className={LINK} aria-expanded={file} data-testid="books-file-open" onClick={() => setFile(!file)}>{t("own.file")}</button></div> : null}
    {ownBooks === false || file ? <>
    <p className="mt-4 max-w-prose">{t("fileAbout")}</p>
    <label className="mt-3 flex min-h-11 w-fit cursor-pointer items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-orange-600" checked={names} data-testid="books-names" onChange={(event) => setNames(event.target.checked)} />{t("names")}</label>
    {names ? <div className="mt-1"><Notice tone="warn" testId="books-names-warn">{t("namesWarn")}</Notice></div> : null}
    <div className="mt-3 flex flex-wrap gap-2.5"><Button asChild className={ROUND}><a href={`${API}/file?month=${month}&what=books${names ? "&names=1" : ""}`} data-testid="books-file"><Download className="h-4 w-4" aria-hidden="true" />{t("download")}</a></Button></div>
    <div className="mt-3 flex flex-wrap gap-x-6"><button type="button" className={LINK} aria-expanded={lines} data-testid="books-lines-open" onClick={() => setLines(!lines)}>{t(lines ? "linesHide" : "linesShow")}</button>
      {ownBooks ? null : <button type="button" className={LINK} data-testid="books-units-again" onClick={() => setAgain(view.units.map((one) => one.unit))}>{t("unitsAgain")}</button>}
      <button type="button" className={LINK} aria-expanded={draft !== null} data-testid="books-accounts-open" onClick={() => { setFailed(false); setDraft(draft ? null : { ...view.accounts }) }}>{t("accounts")}</button></div>
    {lines ? <div className="mt-2 overflow-x-auto rounded-2xl border"><table className="w-full text-left text-[13px] @[34rem]:text-sm" data-testid="books-lines"><thead className="bg-muted/60"><tr>{["debit", "credit", "what", "sum"].map((key) => <th key={key} scope="col" className={cn("px-1.5 py-2.5 font-semibold @[34rem]:px-3", key === "sum" && "text-right")}>{t(`table.${key}`)}</th>)}</tr></thead>
      <tbody>{book.lines.map((line, index) => <tr key={index} className="border-t"><td className="whitespace-nowrap px-1.5 py-2 tabular-nums @[34rem]:px-3">{line.debit}</td><td className="whitespace-nowrap px-1.5 py-2 tabular-nums @[34rem]:px-3">{line.credit}</td><td className="px-1.5 py-2 @[34rem]:px-3">{t(`line.${line.key}`)}{line.named ? `: ${unitName(line.unit)}` : ""}</td><td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums @[34rem]:px-3">{words.money(line.cents, line.currency)}</td></tr>)}</tbody></table></div> : null}
    {draft ? <form className="mt-3 rounded-2xl border p-4" data-testid="books-accounts" onSubmit={(event) => { event.preventDefault(); if (!wrong.length) void save({ accounts: Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, draft[key].trim()])) }).then((ok) => { if (ok) setDraft(null) }); else document.getElementById(`books-${wrong[0]}`)?.focus() }}>
      <p className="max-w-prose text-sm text-muted-foreground">{t("accountsAbout")}</p>
      <div className="mt-3 grid gap-3 @[34rem]:grid-cols-2 @[60rem]:grid-cols-3">{ACCOUNT_KEYS.map((key) => <div key={key} className="min-w-0"><label htmlFor={`books-${key}`} className="block text-sm font-semibold">{t(`account.${key}`)}</label><Input id={`books-${key}`} inputMode="decimal" maxLength={16} placeholder={DEFAULT_ACCOUNTS[key]} value={draft[key]} disabled={busy} className={cn("mt-1 min-h-12 rounded-xl text-base tabular-nums", wrong.includes(key) && PROBLEM_FIELD)} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />{wrong.includes(key) ? <FieldProblem text={t("accountWrong")} /> : (draft[key].trim() || DEFAULT_ACCOUNTS[key]) === DEFAULT_ACCOUNTS[key] ? <p className="mt-1 text-xs text-muted-foreground">{t("accountName", { name: ACCOUNT_NAMES[key] })}</p> : null}</div>)}</div>
      <div className="mt-4 flex flex-wrap gap-2"><Button type="submit" variant="outline" className={ROUND} disabled={busy} data-testid="books-accounts-save">{t("save")}</Button><Button type="button" variant="ghost" className={ROUND} disabled={busy} onClick={() => setDraft(null)}>{t("cancel")}</Button></div></form> : null}
    </> : null}{problem}
  </div>
}
