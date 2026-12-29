"use client"

/**
 * «Pulun ayarları» (ERP card 031, rules A-27, A-28, A-60–A-63; the owner's pictures docs/mockups/erp-money): our bank
 * accounts as cards, how long a debt may wait with an example that counts itself, and the articles that say what the
 * money went to. «Cədvəl» is the program's own lists with every column.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, FileUp, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { CurrencyChoice } from "@/components/erp/currency-parts"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { BANK_ACCOUNT_KINDS, bankAccountProblem, BOOKS_CURRENCY, shortAccount, type BankAccountField, type BankAccountKind, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { CASH_ITEM_NAME_MAX, CASH_MOVEMENT_KEYS, CASH_MOVEMENTS, MOVEMENT_WAY, type CashFlowItem, type CashMovement } from "@/lib/erp/cash-flow-items"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { addDays, TERM_DAYS_MAX, type PaymentTerms } from "@/lib/erp/payment-terms"
import { cn } from "@/lib/utils"

interface Accounts {
  accounts: BankAccountRow[]
  onCards: { legalEntityId: string; legalEntityName: string; bankName: string; accountNumber: string }[]
  legalEntities: { id: string; name: string }[]
  mayWrite: boolean
}
interface Items { items: CashFlowItem[]; mayWrite: boolean }
interface Terms { terms: PaymentTerms; mayWrite: boolean }
/** What the form opens with: an account of the list, or a new one with what is known of it. */
type Opened = { account: BankAccountRow } | { account: null; bankName: string; accountNumber: string; legalEntityId: string }

const GO = "text-orange-800 dark:text-orange-300"
export const bankPicture = (kind: BankAccountKind) => (kind === "vat_deposit" ? "vatacc" : "bank")

export function MoneySettings() {
  const t = useTranslations("erpWork.money")
  const problemText = useErpProblem()
  const guide = useScreenGuide("moneySettings")
  const [look, setLook] = useLook()
  const [accounts, setAccounts] = useState<Accounts | null>(null)
  const [items, setItems] = useState<Items | null>(null)
  const [terms, setTerms] = useState<Terms | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(() => Promise.all([erpRequest<Accounts>("/bank-accounts"), erpRequest<Items>("/cash-flow-items"), erpRequest<Terms>("/payment-terms")])
    .then(([first, second, third]) => { setAccounts(first); setItems(second); setTerms(third); setFailed("") })
    .catch((error) => setFailed(problemText(error))), [problemText])
  useEffect(() => { void load() }, [load])
  const ready = accounts && items && terms && look
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="money-settings">
      <Link href="/accounting/settings" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("settings.back")}</Link>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="bank" from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("settings.title")}</h1><p className="max-w-3xl text-muted-foreground">{t("settings.text")}</p><GuideButton guide={guide} /></div>
        {look && <LookSwitch look={look} onChange={setLook} />}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="money-failed">{failed}</p>}
      {!ready ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("settings.title")} /></div> : (
        <>
          <OurAccounts data={accounts} table={look === "sheet"} onChanged={load} />
          <div className="grid gap-4 @[60rem]:grid-cols-2">
            <PaymentTermsBlock data={terms} table={look === "sheet"} onSaved={(next) => setTerms((before) => before && ({ ...before, terms: next }))} />
            <Articles data={items} table={look === "sheet"} onChanged={load} />
          </div>
        </>
      )}
    </div>
  )
}

/** «Банковские счета»: a card for each, and the form of one in its place. */
function OurAccounts({ data, table, onChanged }: { data: Accounts; table: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations("erpWork.money.accounts")
  const modules = useOrgModules()
  const { day } = useDays()
  const [opened, setOpened] = useState<Opened | null>(null)
  const several = data.legalEntities.length > 1
  const blank = (known?: Accounts["onCards"][number]): Opened => ({ account: null, bankName: known?.bankName ?? "", accountNumber: known?.accountNumber ?? "", legalEntityId: known?.legalEntityId ?? (several ? "" : data.legalEntities[0]?.id ?? "") })
  const said = (one: BankAccountRow) => (one.closedOn ? <Tag>{t("closed", { day: day(one.closedOn) })}</Tag> : one.currency !== BOOKS_CURRENCY ? <Tag tone="good">{t("inCurrency", { currency: one.currency })}</Tag>
    : one.kind === "vat_deposit" ? <Tag tone="hot">{t("onlyVat")}</Tag> : !one.legalEntityId ? <Tag tone="hot">{t("whose")}</Tag> : null)
  if (opened) return <AccountForm key={opened.account?.id ?? "new"} data={data} opened={opened} onClose={() => setOpened(null)} onSaved={async () => { await onChanged(); setOpened(null) }} />
  const add = data.mayWrite && data.legalEntities.length > 0
  const empty = !data.accounts.length && !data.onCards.length
  return (
    <Block title={t("title")} testId="bank-accounts" className="@container" side={add && !empty && (
      <span className="flex flex-wrap gap-2">
        {modules.has("warehouse") && <Button asChild variant="outline" className="min-h-10"><Link href="/warehouse/file-load?catalog=bankAccounts" data-testid="accounts-file"><FileUp className="size-4" aria-hidden /> {t("fromFile")}</Link></Button>}
        <Button className="min-h-10 px-5" onClick={() => setOpened(blank())} data-testid="account-add"><Plus className="size-4" aria-hidden /> {t("add")}</Button>
      </span>
    )}>
      {empty && (
        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-muted/60 p-4" data-testid="accounts-empty">
          <Picture name="bank" from="accounting" />
          <div className="min-w-0 flex-1 basis-60"><b className="block text-lg leading-tight">{t("empty")}</b><span className="text-muted-foreground">{t(data.legalEntities.length ? "emptyText" : "noOrganization")}</span></div>
          {add ? <Button className="min-h-11 px-6 max-sm:w-full" onClick={() => setOpened(blank())} data-testid="account-add">{t("add")}</Button>
            : !data.legalEntities.length && <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><Link href="/accounting/settings/organizations">{t("organizations")}</Link></Button>}
        </div>
      )}
      {/* The account written on the organization's card: one press puts it into the list. */}
      {data.mayWrite && data.onCards.map((one) => (
        <div key={`${one.legalEntityId}|${one.accountNumber}`} className="mb-3 flex flex-wrap items-center gap-4 rounded-2xl bg-primary/8 p-3.5" data-testid="account-on-card">
          <Picture name="bank" from="accounting" />
          <div className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{[one.bankName, one.accountNumber].filter(Boolean).join(", ")}</b><span className="block text-sm leading-snug text-muted-foreground">{t("onCard", { name: one.legalEntityName })}</span></div>
          <Button className="min-h-11 max-sm:w-full" onClick={() => setOpened(blank(one))} data-testid="account-take">{t("take")}</Button>
        </div>
      ))}
      {data.accounts.length > 0 && (table ? (
        <div className="relative overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" data-testid="accounts-table">
            <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {(["number", "bank", "kind", "currency", "organization", "openedOn", "closedOn"] as const).map((one) => <th key={one} className="px-3 py-2.5">{t(`columns.${one}`)}</th>)}{data.mayWrite && <th className="px-3 py-2.5"><span className="sr-only">{t("edit")}</span></th>}
            </tr></thead>
            <tbody>
              {data.accounts.map((one) => (
                <tr key={one.id} className="border-b last:border-b-0" data-testid={`account-row-${one.id}`}>
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium tabular-nums">{one.accountNumber}</td><td className="px-3 py-2.5">{one.bankName}</td><td className="whitespace-nowrap px-3 py-2.5">{t(`kinds.${one.kind}`)}</td><td className="px-3 py-2.5">{one.currency}</td>
                  <td className="px-3 py-2.5">{one.legalEntityName}</td><td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{one.openedOn?.split("-").reverse().join(".")}</td><td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{one.closedOn?.split("-").reverse().join(".")}</td>
                  {data.mayWrite && <td className="px-3 py-1.5 text-right"><Button variant="outline" size="sm" className="min-h-9" onClick={() => setOpened({ account: one })} data-testid={`account-edit-${one.id}`}>{t("edit")}</Button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 @[38rem]:grid-cols-2 @[64rem]:grid-cols-3" data-testid="account-cards">
          {data.accounts.map((one) => (
            <li key={one.id} className={cn("flex min-w-0 flex-col gap-3 rounded-2xl bg-muted/60 p-3.5", one.closedOn && "opacity-70")} data-testid={`account-${one.id}`}>
              <div className="flex items-start gap-3.5">
                <Picture name={bankPicture(one.kind)} from="accounting" />
                <div className="min-w-0 flex-1"><b className="block break-words text-[1.05rem] leading-snug">{one.kind === "vat_deposit" ? t("vatDeposit") : one.bankName}</b><span className="block break-all text-sm tabular-nums text-muted-foreground" title={one.accountNumber}>{shortAccount(one.accountNumber)} · {one.currency}</span></div>
              </div>
              <div className="mt-auto flex min-h-10 flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">{t(`kinds.${one.kind}`)}{several && one.legalEntityName ? ` · ${one.legalEntityName}` : ""}</span>
                <span className="flex flex-wrap items-center gap-2">{said(one)}{data.mayWrite && <Button variant="outline" size="sm" className="min-h-10 bg-card" onClick={() => setOpened({ account: one })} data-testid={`account-edit-${one.id}`}><Pencil className="size-3.5" aria-hidden /> {t("edit")}</Button>}</span>
              </div>
            </li>
          ))}
        </ul>
      ))}
    </Block>
  )
}

interface AccountFields { legalEntityId: string; kind: BankAccountKind; bankName: string; bankCode: string; swiftCode: string; accountNumber: string; openedOn: string; closedOn: string; currency: string }

/** The card of an account (rule A-61): whose, which bank, the number, its kind; the days — for who keeps them. */
function AccountForm({ data, opened, onSaved, onClose }: { data: Accounts; opened: Opened; onSaved: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations("erpWork.money.accounts")
  const problemText = useErpProblem()
  const { account } = opened
  const [fields, setFields] = useState<AccountFields>(account ? {
    legalEntityId: account.legalEntityId ?? "", kind: account.kind, bankName: account.bankName, bankCode: account.bankCode, swiftCode: account.swiftCode, accountNumber: account.accountNumber, openedOn: account.openedOn ?? "", closedOn: account.closedOn ?? "", currency: account.currency,
  } : { legalEntityId: "legalEntityId" in opened ? opened.legalEntityId : "", kind: "settlement", bankName: "bankName" in opened ? opened.bankName : "", bankCode: "", swiftCode: "", accountNumber: "accountNumber" in opened ? opened.accountNumber : "", openedOn: "", closedOn: "", currency: BOOKS_CURRENCY })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [refused, setRefused] = useState<{ field: BankAccountField; problem: string } | null>(null)
  const type = (patch: Partial<AccountFields>) => { setRefused(null); setFields((before) => ({ ...before, ...patch })) }
  const written = { ...fields, openedOn: fields.openedOn || null, closedOn: fields.closedOn || null }
  const wrong = !fields.legalEntityId ? { field: "legalEntityId" as const, problem: "required" } : bankAccountProblem(written)
  const shown = refused ?? (tried ? wrong : null)
  const under = (field: BankAccountField) => (shown?.field === field ? <FieldProblem text={t(`problems.${field}.${shown.problem}` as never)} testId={`problem-${field}`} /> : null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (wrong) return
    setBusy(true)
    try {
      await erpRequest(account ? `/bank-accounts/${encodeURIComponent(account.id)}` : "/bank-accounts", { method: account ? "PATCH" : "POST", body: { ...written, ...(account ? { updatedAt: account.updatedAt } : {}) } })
      toast.success(t("saved"))
      await onSaved()
    } catch (error) {
      if (error instanceof ErpError && error.code === "BANK_ACCOUNT_EXISTS") setRefused({ field: "accountNumber", problem: "exists" })
      else if (error instanceof ErpError && error.code === "BANK_ACCOUNT_USED") setRefused({ field: error.more.field === "currency" ? "currency" : "legalEntityId", problem: "used" })
      else setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const text = (field: "bankName" | "accountNumber" | "bankCode" | "swiftCode", max: number, wide = false) => (
    <div className={cn(wide && "@[36rem]:col-span-2")}>
      <Label htmlFor={`account-${field}`}>{t(`fields.${field}`)}</Label>
      <Input id={`account-${field}`} value={fields[field]} maxLength={max} autoComplete={NO_AUTOFILL} onChange={(event) => type({ [field]: event.target.value })} className={cn("mt-1.5 h-11", field !== "bankName" && "tabular-nums", shown?.field === field && PROBLEM_FIELD)} data-testid={`account-${field}`} />
      {under(field)}
    </div>
  )
  return (
    <form className={cn(BLOCK, "@container space-y-5")} onSubmit={(event) => void save(event)} data-testid="account-form">
      <div className="flex items-center gap-3.5"><Picture name={bankPicture(fields.kind)} from="accounting" /><div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight">{t(account ? "editTitle" : "newTitle")}</h2><p className="text-sm text-muted-foreground">{t("formText")}</p></div></div>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="account-failed">{failed}</p>}
      {(data.legalEntities.length > 1 || shown?.field === "legalEntityId") && (
        <div>
          <h3 className="mb-2 font-bold">{t("ofWhom")}</h3>
          <div className="flex flex-wrap gap-2">{data.legalEntities.map((one) => <Pill key={one.id} on={fields.legalEntityId === one.id} onPress={() => type({ legalEntityId: one.id })} testId={`account-entity-${one.id}`}>{one.name}</Pill>)}</div>
          {under("legalEntityId")}
        </div>
      )}
      <div>
        <h3 className="mb-2 font-bold">{t("whichKind")}</h3>
        <div className="flex flex-wrap gap-2">{BANK_ACCOUNT_KINDS.map((one) => <Pill key={one} on={fields.kind === one} onPress={() => type({ kind: one, ...(one === "vat_deposit" ? { currency: BOOKS_CURRENCY } : {}) })} testId={`account-kind-${one}`}>{t(`kinds.${one}`)}</Pill>)}</div>
        {fields.kind === "vat_deposit" && <p className="mt-2 text-sm text-muted-foreground" data-testid="account-vat-means">{t("vatMeans")}</p>}
      </div>
      {fields.kind !== "vat_deposit" && <div><h3 className="mb-2 font-bold">{t("whichCurrency")}</h3><CurrencyChoice value={fields.currency} onPick={(currency) => type({ currency })} testId="account-currency" />{under("currency")}</div>}
      <div className="grid gap-3 @[36rem]:grid-cols-2">{text("accountNumber", 40, true)}{text("bankName", 200, true)}{text("bankCode", 20)}{text("swiftCode", 11)}
        {(["openedOn", "closedOn"] as const).map((field) => (
          <div key={field}>
            <Label htmlFor={`account-${field}`}>{t(`fields.${field}`)}</Label>
            <Input id={`account-${field}`} type="date" value={fields[field]} onChange={(event) => type({ [field]: event.target.value })} className={cn("mt-1.5 h-11 tabular-nums", shown?.field === field && PROBLEM_FIELD)} data-testid={`account-${field}`} />
            {field === "closedOn" && (under("closedOn") ?? <p className="mt-1 text-xs text-muted-foreground">{t("closedHint")}</p>)}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" className="min-h-12 px-7 text-base font-semibold max-sm:w-full" disabled={busy} data-testid="account-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button>
        <Button type="button" variant="ghost" className={cn("min-h-11", GO)} onClick={onClose} data-testid="account-cancel">{t("cancel")}</Button>
      </div>
    </form>
  )
}

/** «Сроки оплаты» (rules A-27, A-28): two numbers of days, and what they make of a sale of the 20th. */
function PaymentTermsBlock({ data, table, onSaved }: { data: Terms; table: boolean; onSaved: (terms: PaymentTerms) => void }) {
  const t = useTranslations("erpWork.money.terms")
  const problemText = useErpProblem()
  const { day } = useDays()
  const [typed, setTyped] = useState<Record<keyof PaymentTerms, string>>({ customerDays: String(data.terms.customerDays), supplierDays: String(data.terms.supplierDays), invoiceDays: String(data.terms.invoiceDays) })
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const read = (text: string) => (/^\d{1,4}$/.test(text.trim()) && Number(text) <= TERM_DAYS_MAX ? Number(text) : null)
  const rows: readonly (keyof PaymentTerms)[] = table ? ["customerDays", "supplierDays", "invoiceDays"] : ["customerDays", "supplierDays"]
  const next = { customerDays: read(typed.customerDays), supplierDays: read(typed.supplierDays), invoiceDays: read(typed.invoiceDays) }
  const bad = (Object.keys(next) as (keyof PaymentTerms)[]).some((key) => next[key] === null)
  const changed = (Object.keys(next) as (keyof PaymentTerms)[]).some((key) => next[key] !== data.terms[key])
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (bad) return
    setBusy(true)
    try {
      onSaved((await erpRequest<{ terms: PaymentTerms }>("/payment-terms", { method: "PUT", body: next })).terms)
      toast.success(t("saved"))
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const example = "2026-12-20"
  return (
    <form className={cn(BLOCK, "flex flex-col")} onSubmit={(event) => void save(event)} data-testid="payment-terms">
      <div className="mb-3 flex items-start gap-3.5"><Picture name="term" from="accounting" /><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("title")}</h2><p className="text-sm leading-snug text-muted-foreground">{t("text")}</p></div></div>
      {failed && <p className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{failed}</p>}
      <ul className="grid gap-2">
        {rows.map((key) => (
          <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-muted/60 p-3.5">
            <label htmlFor={`terms-${key}`} className="min-w-0 flex-1 basis-44 font-semibold leading-snug">{t(`rows.${key}`)}{key === "invoiceDays" && <span className="block text-sm font-normal text-muted-foreground">{t("invoiceNote")}</span>}</label>
            {data.mayWrite ? (
              <span className="flex items-center gap-2"><Input id={`terms-${key}`} value={typed[key]} inputMode="numeric" maxLength={4} onChange={(event) => setTyped((before) => ({ ...before, [key]: event.target.value }))} className={cn("h-11 w-20 bg-card text-center text-lg font-bold tabular-nums", next[key] === null && PROBLEM_FIELD)} data-testid={`terms-${key}`} /><span className="text-sm text-muted-foreground">{t(key === "invoiceDays" ? "workingDays" : "days")}</span></span>
            ) : <b className="text-lg tabular-nums" id={`terms-${key}`}>{t("count", { count: data.terms[key] })}</b>}
            {next[key] === null && <p className="basis-full text-sm font-semibold text-destructive" role="alert" data-testid={`problem-${key}`}>{t("badDays")}</p>}
          </li>
        ))}
      </ul>
      {/* The same thing drawn: the day of a sale, the days between, the day the money is waited for. */}
      <div className="mt-3 flex flex-1 flex-col justify-center gap-3.5 rounded-2xl bg-primary/8 p-4" data-testid="terms-example">
        <div className="flex items-center gap-2.5" aria-hidden>
          <ExampleDay title={t("soldOn")} day={day(example)} />
          <span className="flex min-w-10 flex-1 flex-col items-center gap-1"><b className="whitespace-nowrap text-sm tabular-nums text-orange-800 dark:text-orange-300">{t("count", { count: next.customerDays ?? 0 })}</b><span className="h-1 w-full rounded-full bg-primary/50" /></span>
          <ExampleDay title={t("paidBy")} day={day(addDays(example, next.customerDays ?? 0))} strong />
        </div>
        <p className="text-sm leading-snug">{t("example", { sold: day(example), days: next.customerDays ?? 0, until: day(addDays(example, next.customerDays ?? 0)) })} <span className="text-muted-foreground">{t("exampleContract")}</span></p>
      </div>
      {data.mayWrite && (changed || bad) && <Button type="submit" className="mt-3.5 min-h-11 px-6 max-sm:w-full" disabled={busy || bad} data-testid="terms-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button>}
    </form>
  )
}

function ExampleDay({ title, day, strong = false }: { title: string; day: string; strong?: boolean }) {
  return <span className={cn("grid min-w-0 gap-0.5 rounded-xl border bg-card px-2.5 py-2.5 text-center sm:px-3.5", strong && "border-primary")}><span className="text-xs leading-tight text-muted-foreground">{title}</span><b className="whitespace-nowrap leading-tight">{day}</b></span>
}

/** The articles one meets every day stand first; the rest behind a press. */
const EVERY_DAY = ["supplier_payment", "customer_payment", "other_taxes", "bank_fees", "own_transfer"] as const
const ITEM_PICTURE: Partial<Record<string, string>> = { supplier_payment: "pay", customer_payment: "in", other_taxes: "tax", bank_fees: "fee", own_transfer: "swap", customer_refund: "refund", supplier_refund: "refund" }

/** «Статьи движения денежных средств» (rules A-62, A-63). */
function Articles({ data, table, onChanged }: { data: Items; table: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations("erpWork.money.articles")
  const problemText = useErpProblem()
  const [all, setAll] = useState(false)
  const [opened, setOpened] = useState<CashFlowItem | "new" | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const everyDay = EVERY_DAY.flatMap((key) => data.items.find((one) => one.key === key) ?? [])
  const shown = all || table ? data.items : everyDay
  const way = (one: CashFlowItem) => (one.movement ? t(`way.${MOVEMENT_WAY[one.movement]}`) : one.key === "own_transfer" ? t("way.own") : "")
  const remove = async (one: CashFlowItem) => {
    setBusy(true)
    try {
      await erpRequest(`/cash-flow-items/${encodeURIComponent(one.id)}`, { method: "DELETE" })
      setFailed("")
      await onChanged()
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Block title={t("title")} side={<Tag testId="articles-count">{t("count", { count: data.items.length })}</Tag>} testId="cash-items">
      <p className="-mt-1.5 mb-3 text-sm leading-snug text-muted-foreground">{t("text")}</p>
      {failed && <p className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="articles-failed">{failed}</p>}
      {opened ? <ArticleForm item={opened === "new" ? null : opened} onClose={() => setOpened(null)} onSaved={async () => { await onChanged(); setOpened(null) }} /> : (
        <>
          <ul className="grid gap-2">
            {shown.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl bg-muted/60 p-2.5" data-testid={`article-${one.id}`}>
                <Picture name={ITEM_PICTURE[one.key] ?? (one.movement && MOVEMENT_WAY[one.movement] === "in" ? "in" : one.movement ? "other" : "swap")} from="accounting" size="sm" />
                <span className="min-w-0 flex-1 basis-40"><b className="block break-words font-semibold leading-snug">{one.name}</b>{table && one.movement && <span className="block text-sm leading-snug text-muted-foreground">{CASH_MOVEMENTS[one.movement]}</span>}</span>
                {!table && way(one) && <span className="text-sm text-muted-foreground">{way(one)}</span>}
                {data.mayWrite && (all || table) && (
                  <span className="flex gap-1">
                    <Button variant="ghost" size="sm" className={cn("min-h-9", GO)} onClick={() => setOpened(one)} data-testid={`article-edit-${one.id}`}>{t("edit")}</Button>
                    {!one.key && <Button variant="ghost" size="sm" className="min-h-9" disabled={busy} onClick={() => void remove(one)} data-testid={`article-delete-${one.id}`}><Trash2 className="size-4" aria-hidden /> {t("delete")}</Button>}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3.5 flex flex-wrap gap-2">
            {!table && <Button variant="outline" className="min-h-11" aria-expanded={all} onClick={() => setAll((before) => !before)} data-testid="articles-all">{t(all ? "fewer" : "all")}</Button>}
            {data.mayWrite && (all || table) && <Button variant="outline" className="min-h-11" onClick={() => setOpened("new")} data-testid="article-add"><Plus className="size-4" aria-hidden /> {t("add")}</Button>}
          </div>
        </>
      )}
    </Block>
  )
}

function ArticleForm({ item, onSaved, onClose }: { item: CashFlowItem | null; onSaved: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations("erpWork.money.articles")
  const problemText = useErpProblem()
  const [name, setName] = useState(item?.name ?? "")
  const [movement, setMovement] = useState<CashMovement | "">(item?.movement ?? "")
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) { setProblem(t("noName")); return }
    setBusy(true)
    try {
      await erpRequest(item ? `/cash-flow-items/${encodeURIComponent(item.id)}` : "/cash-flow-items", { method: item ? "PATCH" : "POST", body: { name: name.trim(), movement, ...(item ? { updatedAt: item.updatedAt } : {}) } })
      toast.success(t("saved"))
      await onSaved()
    } catch (error) {
      setProblem(error instanceof ErpError && error.code === "CASH_ITEM_EXISTS" ? t("exists") : problemText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="space-y-3.5" onSubmit={(event) => void save(event)} data-testid="article-form">
      <div>
        <Label htmlFor="article-name">{t("name")}</Label>
        <Input id="article-name" value={name} maxLength={CASH_ITEM_NAME_MAX} onChange={(event) => { setName(event.target.value); setProblem("") }} className={cn("mt-1.5 h-11", problem && PROBLEM_FIELD)} data-testid="article-name" />
        {problem && <FieldProblem text={problem} testId="problem-article" />}
      </div>
      <div>
        <Label htmlFor="article-movement">{t("movement")}</Label>
        <select id="article-movement" value={movement} onChange={(event) => setMovement(event.target.value as CashMovement | "")} className="mt-1.5 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm" data-testid="article-movement">
          <option value="">{t("noMovement")}</option>{CASH_MOVEMENT_KEYS.map((one) => <option key={one} value={one}>{CASH_MOVEMENTS[one]}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap gap-2.5"><Button type="submit" className="min-h-11 px-6 max-sm:w-full" disabled={busy} data-testid="article-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button><Button type="button" variant="ghost" className={cn("min-h-11", GO)} onClick={onClose}>{t("cancel")}</Button></div>
    </form>
  )
}
