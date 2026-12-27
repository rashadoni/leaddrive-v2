"use client"

/** The company's own accounts with what is on them, the cash desk a person counts, and the statements uploaded. */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { CreditCard, EllipsisVertical, FileText, Loader2, Pencil, Plus, Power, Star, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { fieldClass, Labelled, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { typedNumber } from "@/lib/clm/contract-documents"
import { CURRENCY_SYMBOLS, defaultCurrencyCode } from "@/lib/currency"
import { BOOKS_PLACES } from "@/lib/finance/books-places"
import { useBankAccounts, useDeleteBankAccount, useDeleteStatement, useSaveCashDesk, useUpdateBankAccount } from "@/lib/finance/hooks"
import { cents } from "@/lib/finance/open-items"
import type { BankAccount, BankData } from "@/lib/finance/types"
import { cn } from "@/lib/utils"
import { useBooksOpen } from "../books-strip"
import { BankAccountDialog } from "./account-dialog"
import { isOld, MONEY_TONE, useBankWords } from "./kit"

const TITLE = "px-2 pb-1.5 pt-4 text-[17px] font-bold tracking-tight @[760px]:px-3.5"
const ICON = "grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[#f7f5f3] dark:bg-[#efe9e4]"

export function AccountsView({ data, canWrite, canDelete, onUpload, onAccount }: { data: BankData; canWrite: boolean; canDelete: boolean; onUpload: (account: string) => void; onAccount: (id: string) => void }) {
  const words = useBankWords()
  const { t, money, day } = words
  const books = useTranslations("financeBooks")
  const booksOpen = useBooksOpen()
  // The board knows the open accounts; the closed ones and the numbers of each are the list's own.
  const { data: all } = useBankAccounts()
  const update = useUpdateBankAccount()
  const removeAccount = useDeleteBankAccount()
  const removeFile = useDeleteStatement()
  const [editing, setEditing] = useState<BankAccount | "new" | null>(null)
  const [removing, setRemoving] = useState<BankAccount | null>(null)
  const [file, setFile] = useState<BankData["statements"][number] | null>(null)
  const [counting, setCounting] = useState(false)
  const change = (id: string, input: { isDefault?: boolean; isActive?: boolean }) => update.mutate({ id, ...input }, { onError: (error) => { toast.error(words.refusal(error)) } })
  const accounts = all ?? []

  const state = (tone: keyof typeof MONEY_TONE, title: string, sub: string) => (
    <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", MONEY_TONE[tone])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{title}</b><span className="block text-[13.5px] leading-snug text-muted-foreground">{sub}</span></div>
  )
  const sum = (text: string) => <b className="order-1 whitespace-nowrap text-right text-[16.5px] font-bold tabular-nums tracking-tight @[760px]:order-none">{text}</b>

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="accounts-view">
      <section className={cn(PANEL, "px-1.5 pb-3 pt-1.5 @[760px]:px-2")}>
        <h2 className={TITLE}>{t("acc.yours")}</h2>
        {accounts.map((account, index) => {
          const shown = data.accounts.find((one) => one.id === account.id)
          const old = isOld(shown?.balanceOn ?? null)
          return (
            <div key={account.id} className={cn(rowClass(index === 0), !account.isActive && "opacity-70")} data-testid="account-row" data-account={account.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <span className={ICON}><img src="/icons/accounting/bank.svg" alt="" className="h-7 w-7" /></span>
              <button type="button" disabled={!shown} onClick={() => onAccount(account.id)} className="group min-w-[33%] flex-1 basis-0 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <b className="block text-[15.5px] font-semibold leading-snug underline-offset-4 [overflow-wrap:anywhere] group-enabled:group-hover:underline">{account.accountName}{account.isDefault && <span className="ml-2 whitespace-nowrap rounded-full bg-orange-50 px-2 py-0.5 text-[12.5px] font-medium text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">{t("acc.main")}</span>}</b>
                <span className="block text-[13.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{account.accountNumber || account.bankName}</span>
              </button>
              {!account.isActive ? state("off", t("acc.closed"), account.currency)
                : shown?.balanceOn ? state(old ? "wait" : "good", t(old ? "acc.stale" : "acc.fresh"), shown.inBooks ? books("bank.account", { day: day(shown.balanceOn) }) : day(shown.balanceOn)) : state("wait", t("acc.none"), shown?.inBooks ? books("bank.kept") : account.currency)}
              {sum(shown?.amount == null ? "—" : money(shown.amount, account.currency))}
              <div className="order-3 flex items-center justify-end gap-1 @[760px]:order-none">
                {account.isActive && shown?.inBooks && booksOpen && <Button asChild variant="outline" className={cn(ROW_BUTTON, "min-w-0 flex-1 px-2")}><Link href={BOOKS_PLACES.statement} data-testid="account-there">{t("acc.upload")}</Link></Button>}
                {canWrite && account.isActive && !shown?.inBooks && <Button variant="outline" className={cn(ROW_BUTTON, "min-w-0 flex-1 px-2")} data-testid="account-upload" onClick={() => onUpload(account.id)}>{t("acc.upload")}</Button>}
                {canWrite && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-10 w-9 shrink-0 !rounded-xl" aria-label={`${t("acc.more")}: ${account.accountName}`} data-testid="account-more"><EllipsisVertical aria-hidden /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(account)}><Pencil className="mr-2 h-4 w-4" aria-hidden />{t("acc.edit")}</DropdownMenuItem>
                      {!account.isDefault && account.isActive && <DropdownMenuItem onSelect={() => change(account.id, { isDefault: true })}><Star className="mr-2 h-4 w-4" aria-hidden />{t("acc.setMain")}</DropdownMenuItem>}
                      <DropdownMenuItem onSelect={() => change(account.id, { isActive: !account.isActive })}><Power className="mr-2 h-4 w-4" aria-hidden />{t(account.isActive ? "acc.shut" : "acc.reopen")}</DropdownMenuItem>
                      {canDelete && <DropdownMenuItem className="text-red-700 dark:text-red-400" onSelect={() => setRemoving(account)}><Trash2 className="mr-2 h-4 w-4" aria-hidden />{t("acc.remove")}</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>
          )
        })}
        <div className={rowClass(accounts.length === 0)} data-testid="desk-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className={ICON}><img src="/icons/accounting/cash.svg" alt="" className="h-7 w-7" /></span>
          <button type="button" onClick={() => onAccount("cash")} className="group min-w-[33%] flex-1 basis-0 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><b className="block text-[15.5px] font-semibold leading-snug underline-offset-4 group-hover:underline">{t("acc.desk")}</b><span className="block text-[13.5px] leading-snug text-muted-foreground">{t("acc.cash")}</span></button>
          {data.desk?.inBooks ? state("good", books("bank.desk"), books("bank.deskText")) : data.desk ? state("good", t("acc.counted", { day: day(data.desk.countedAt) }), t("acc.moves")) : state("off", t("acc.notCounted"), t("acc.byHand"))}
          {sum(data.desk ? money(data.desk.amount, data.desk.currency) : "—")}
          {data.desk?.inBooks ? booksOpen && <Button asChild variant="outline" className={ROW_BUTTON}><Link href={BOOKS_PLACES.cash} data-testid="desk-there">{t("open")}</Link></Button>
            : canWrite && <Button variant="outline" className={ROW_BUTTON} aria-expanded={counting} data-testid="desk-count" onClick={() => setCounting(!counting)}>{t(counting ? "close" : "acc.count")}</Button>}
        </div>
        {counting && <CountDesk desk={data.desk} onDone={() => setCounting(false)} />}
        {canWrite && <div className="px-2 pt-3 @[760px]:px-3.5"><Button variant="outline" className="h-11 !rounded-xl text-[15px]" data-testid="account-add" onClick={() => setEditing("new")}><Plus aria-hidden />{t("acc.add")}</Button></div>}
      </section>

      <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} data-testid="bank-statements">
        <h2 className={TITLE}>{t("acc.files")}</h2>
        {data.statements.length === 0 && <p className="px-2 pb-4 text-muted-foreground @[760px]:px-3.5">{t("acc.noFiles")}</p>}
        {data.statements.map((one, index) => (
          <div key={one.id} className={rowClass(index === 0)} data-testid="statement-row">
            <span className={ICON}><FileText className="h-5 w-5 text-[#6b5b50]" aria-hidden /></span>
            <div className="min-w-[33%] flex-1 basis-0"><b className="block text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere]">{one.fileName}</b><span className="block text-[13.5px] leading-snug text-muted-foreground">{accounts.find((account) => account.id === one.bankAccountId)?.accountName}</span></div>
            <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className="block text-[14.5px] font-semibold">{one.periodFrom ? `${day(one.periodFrom)} – ${day(one.periodTo)}` : day(one.uploadedAt)}</b><span className="block text-[13.5px] text-muted-foreground">{t("acc.lines", { count: one.lineCount })}</span></div>
            <span className="hidden @[760px]:block" />
            <div className="order-3 flex min-w-0 items-center gap-1 @[760px]:order-none">
              <Button asChild variant="outline" className={cn(ROW_BUTTON, "min-w-0 flex-1 px-2")}><a href={`/api/finance/bank/statements/${one.id}/export`} aria-label={`${t("acc.file")}: ${one.fileName}`} data-testid="statement-download">{t("acc.download")}</a></Button>
              {canDelete && one.deletable && <Button variant="ghost" size="icon" className="h-10 w-9 shrink-0 !rounded-xl" aria-label={`${t("acc.removeFile")}: ${one.fileName}`} data-testid="statement-remove" onClick={() => setFile(one)}><Trash2 aria-hidden /></Button>}
            </div>
          </div>
        ))}
      </section>

      {editing && <BankAccountDialog account={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
      {removing && <ConfirmDialog open onOpenChange={(open) => { if (!open) setRemoving(null) }} title={words.ba("deleteTitle")} description={words.ba("deleteText", { name: removing.accountName })} confirmLabel={t("acc.remove")}
        onConfirm={async () => { try { await removeAccount.mutateAsync(removing.id) } catch (error) { throw new Error(words.refusal(error)) } }} />}
      {file && <ConfirmDialog open onOpenChange={(open) => { if (!open) setFile(null) }} title={t("acc.removeFile")} description={t("acc.removeFileText", { name: file.fileName })} confirmLabel={t("acc.remove")}
        onConfirm={async () => { try { await removeFile.mutateAsync(file.id) } catch (error) { throw new Error(words.refusal(error)) } toast.success(t("acc.fileRemoved")) }} />}
    </div>
  )
}

/** «Kassada indi nə qədər pul var?»: counted by a person; what is paid in cash later is added by itself. */
function CountDesk({ desk, onDone }: { desk: BankData["desk"]; onDone: () => void }) {
  const words = useBankWords()
  const { t, money } = words
  const save = useSaveCashDesk()
  const [typed, setTyped] = useState("")
  const [currency, setCurrency] = useState(desk?.currency ?? defaultCurrencyCode())
  const [problem, setProblem] = useState<string | null>(null)
  const go = async () => {
    const amount = typedNumber(typed)
    if (amount === null || !(amount >= 0)) return setProblem(t("acc.countWrong"))
    try { await save.mutateAsync({ amount: cents(amount), currency }); toast.success(t("acc.countSaved", { sum: money(amount, currency) })); onDone() } catch (error) { setProblem(words.refusal(error)) }
  }
  return (
    <form className="mx-1 mb-2 grid gap-3 rounded-2xl bg-[#f7f5f3] p-4 @[760px]:ml-[74px] @[760px]:mr-3.5 dark:bg-white/[0.06]" data-testid="desk-form" onSubmit={(event) => { event.preventDefault(); void go() }}>
      <Labelled label={t("acc.countAsk")} htmlFor="desk-sum" problem={problem}>
        <div className="flex flex-wrap gap-2">
          <input id="desk-sum" inputMode="decimal" autoFocus value={typed} onChange={(event) => { setTyped(event.target.value); setProblem(null) }} placeholder={desk ? money(desk.amount, desk.currency) : "0,00"} className={cn(fieldClass(false, !!problem), "max-w-[210px]")} />
          <select aria-label={t("acc.currency")} value={currency} onChange={(event) => setCurrency(event.target.value)} className={cn(fieldClass(), "w-auto")}>{Object.keys(CURRENCY_SYMBOLS).map((code) => <option key={code} value={code}>{code}</option>)}</select>
          <Button type="submit" className="h-11 !rounded-xl px-5 text-[15px]" disabled={save.isPending} data-testid="desk-save">{save.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <CreditCard aria-hidden />}{t("save")}</Button>
        </div>
      </Labelled>
    </form>
  )
}
