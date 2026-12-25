"use client"

/**
 * The accounts a document takes (ERP cards 023, 026; rules A-46, A-46a, B-444, B-454, B-463): put by the program from «Nə
 * hansı hesaba düşür», read here for whoever reads «Бухгалтерия». The document keeps only the one it names itself: «Счёт
 * затрат» of «Требование-накладная», «Счёт расходов» of «Списание», «Счёт доходов» of «Оприходование».
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { EntryRow } from "@/components/erp/document-entries"
import type { AccountColumn, DocumentWork, FormLine } from "@/components/erp/document-state"
import { erpRequest } from "@/components/erp/request"
import { Block, Tag } from "@/components/erp/work-parts"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { namesAccount } from "@/lib/erp/account-rules"
import type { CostChoice, DocumentAccounts } from "@/lib/erp/account-rules-store"
import type { DocumentKind } from "@/lib/erp/documents"
import type { ItemKind } from "@/lib/erp/nomenclature"
import { formatFigure, readNumber, SCALE } from "@/lib/erp/document-math"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

/** So many goods in one question, as the server takes them. */
const AT_ONCE = 100
type Answer = DocumentAccounts & { items: Record<string, ItemKind>; costs: CostChoice | null }
type Rows = DocumentAccounts["kinds"][ItemKind]

/** «Счета учёта в документах: Показывать» (rule A-46), remembered by the browser. */
const SHOW = "ld-erp-accounts"
const listeners = new Set<() => void>()
const subscribe = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed) } }
const readShown = () => { try { return window.localStorage.getItem(SHOW) !== "hidden" } catch { return true } }
export function useAccountsShown(): [boolean, (shown: boolean) => void] {
  const shown = useSyncExternalStore(subscribe, readShown, () => true)
  const set = useCallback((next: boolean) => {
    try { window.localStorage.setItem(SHOW, next ? "shown" : "hidden") } catch { /* shown next time again */ }
    for (const changed of listeners) changed()
  }, [])
  return [shown, set]
}

export interface TakenAccounts {
  /** What each account of a line is; null — not known yet, "" — there is no account for it. */
  of: (line: Pick<FormLine, "itemId" | "account">, column: AccountColumn) => string | null
  rows: (itemId: string) => Rows | null
  settlement: DocumentAccounts["settlement"] | null
  names: Record<string, string>
  costs: CostChoice | null
}

/** Asked by the organization, the day and the goods of the document; without an answer the cells stay empty. */
export function useTakenAccounts({ kind, services = false, open, organization, day, itemIds }: { kind: DocumentKind; /** «Услуги»: each line names its account (card 036). */ services?: boolean; open: boolean; organization: string; day: string; itemIds: readonly string[] }): TakenAccounts {
  const [taken, setTaken] = useState<{ of: string; answer: Answer } | null>(null)
  const [kinds, setKinds] = useState<Record<string, ItemKind>>({})
  const place = open && organization && day ? `${organization}|${day}${services ? "|services" : ""}` : ""
  const missing = [...new Set(itemIds)].filter((id) => id && !(id in kinds)).slice(0, AT_ONCE).join(",")
  const needed = place !== "" && (taken?.of !== place || missing !== "")
  useEffect(() => {
    if (!needed) return
    let live = true
    const query = new URLSearchParams({ organization, day, ...(missing ? { items: missing } : {}), ...(services ? { costs: "services" } : namesAccount(kind) ? { costs: kind === "requisition" ? "1" : kind } : {}) })
    erpRequest<Answer>(`/document-accounts?${query.toString()}`).then((answer) => {
      if (!live) return
      setTaken({ of: place, answer })
      // An item that is gone is goods, so that it is not asked about for ever.
      if (missing) setKinds((before) => ({ ...before, ...Object.fromEntries(missing.split(",").map((id) => [id, answer.items?.[id] ?? "goods"])) }))
    }).catch(() => { /* the document works without its accounts */ })
    return () => { live = false }
  }, [day, kind, missing, needed, organization, place, services])
  return useMemo(() => {
    const answer = taken && taken.of === place ? taken.answer : null
    const rows = (itemId: string): Rows | null => (answer?.kinds && itemId && kinds[itemId] ? answer.kinds[kinds[itemId]] : null)
    const code = (value: string | null | undefined, known: boolean) => (known ? value ?? "" : null)
    return {
      rows, settlement: answer?.settlement ?? null, names: answer?.names ?? {}, costs: answer?.costs ?? null,
      of: (line, column) => {
        const row = rows(line.itemId)
        if (column === "account" || column === "senderAccount" || column === "recipientAccount") return line.account || code(row?.stock, row !== null)
        if (column === "vatAccount") return code(kind === "sale" ? row?.saleVat : row?.inputVat, row !== null)
        return column === "incomeAccount" ? code(row?.income, row !== null) : null
      },
    }
  }, [kind, kinds, place, taken])
}

export function AccountCode({ code, name, testId }: { code: string | null; name?: string; testId?: string }) {
  const t = useTranslations("erpWork.accounts")
  if (code === null) return <span data-testid={testId} />
  if (code === "") return <span className="text-sm text-orange-800 dark:text-orange-300" data-testid={testId}>{t("none")}</span>
  return <span title={name || undefined} className="inline-block whitespace-nowrap rounded-lg border bg-card px-2 py-0.5 font-semibold tabular-nums" data-testid={testId}>{code}</span>
}

/** «Счёт затрат» and its cost item (rule A-46a), «Счёт расходов», «Счёт доходов»: the program's own until a person chooses another. */
export function CostFields({ work, value, onChange, idPrefix, narrow = false }: {
  work: DocumentWork; value: { costAccount: string; costItemId: string }; onChange: (next: { costAccount: string; costItemId: string }) => void; idPrefix: string; narrow?: boolean
}) {
  const t = useTranslations("erpWork.accounts")
  const own = useTranslations("erpWork.own")
  const named = work.kind === "surplus" ? own("incomeAccount") : work.kind === "writeoff" ? own("expenseAccount") : t("costAccount")
  const item = work.kind === "surplus" ? own("incomeItem") : t("costItem")
  const costs = work.taken.costs
  const options = useMemo(() => (costs?.accounts ?? []).map((one) => ({ value: one.code, label: `${one.code} ${one.name}` })), [costs])
  if (!costs) return null
  const account = value.costAccount || costs.usual.account
  const byItem = costs.accounts.find((one) => one.code === account)?.byItem === true
  const itemId = value.costItemId || (account === costs.usual.account ? costs.usual.itemId : "")
  return (
    <div className={cn("grid gap-3", narrow ? "min-w-[14rem] gap-1.5" : "sm:grid-cols-2 md:col-span-3")}>
      <div>
        <label htmlFor={`${idPrefix}-account`} className={cn("text-sm font-medium", narrow && "sr-only")}>{named}</label>
        <div className={narrow ? "" : "mt-1.5"}><SearchableSelect id={`${idPrefix}-account`} value={account} options={options} disabled={!work.editable} onValueChange={(costAccount) => onChange({ costAccount, costItemId: "" })} searchPlaceholder={t("find")} noResultsLabel={t("notInList")} /></div>
      </div>
      {byItem && (
        <div>
          <label htmlFor={`${idPrefix}-item`} className={cn("text-sm font-medium", narrow && "sr-only")}>{item}</label>
          <select id={`${idPrefix}-item`} value={itemId} disabled={!work.editable} onChange={(event) => onChange({ costAccount: account, costItemId: event.target.value })} aria-label={item}
            className={cn("h-9 w-full rounded-lg border border-input bg-background px-3 text-sm", !narrow && "mt-1.5")} data-testid={`${idPrefix}-item`}>
            {(account !== costs.usual.account || !costs.usual.itemId) && <option value="">{t("noItem")}</option>}
            {costs.items.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </select>
        </div>
      )}
    </div>
  )
}

const PREVIEWED = 3

/**
 * «Bu itkini hara yazaq?»: the account the document names itself, asked of the accountant in the last step — the usual one
 * or another of the chart — with the entry it will make. Whoever does not read the books is not asked.
 */
export function OwnAccount({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.own")
  const [choosing, setChoosing] = useState(false)
  const { kind, form, taken, accountsOpen, change, totals, sums } = work
  const { costs } = taken
  if (!namesAccount(kind) || !accountsOpen || !form || !costs || form.costAccountsInLines) return null
  const income = kind === "surplus"
  // Put by the program (rules B-444a, B-453a); a chart without it leaves the choice to a person.
  const usual = costs.usual.account
  const nameOf = (code: string) => costs.accounts.find((one) => one.code === code)?.name ?? taken.names[code] ?? ""
  const account = form.costAccount || costs.usual.account
  const other = choosing || (account !== "" && account !== usual)
  const byItem = costs.accounts.find((one) => one.code === account)?.byItem === true
  const itemName = costs.items.find((one) => one.id === (form.costItemId || (account === costs.usual.account ? costs.usual.itemId : "")))?.name ?? ""
  /** The goods by the account they stand on: materials and goods are two entries. */
  const goods = new Map<string | null, string[]>()
  for (const line of form.lines) {
    if (!line.itemId) continue
    const code = line.account || taken.rows(line.itemId)?.stock || null
    goods.set(code, [...(goods.get(code) ?? []), `${line.itemName}, ${readNumber(line.quantity) ? plainQuantity(readNumber(line.quantity)!) : line.quantity} ${line.unit}`])
  }
  const named = { code: account, name: nameOf(account), lines: byItem && itemName ? [itemName] : [] }
  const amount = !income ? t("byCost") : sums && goods.size === 1 ? `${formatFigure(totals.total, SCALE.money)} ₼` : ""
  return (
    <section className="mt-5 border-t pt-5" data-testid="own-account">
      <h2 className="text-xl font-extrabold leading-tight">{t(`ask.${kind}`)}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t(usual ? "itself" : "person")}</p>
      <div className="grid gap-2.5 @[34rem]:grid-cols-2">
        {usual && <Choice on={!other && account === usual} name={t(income ? "offered" : "usual")} text={t("account", { code: usual, name: nameOf(usual) })} onPress={() => { setChoosing(false); change({ costAccount: usual, costItemId: "" }) }} testId="own-usual" />}
        <Choice on={other} name={t("other")} text={other && account && account !== usual ? t("account", { code: account, name: nameOf(account) }) : t("otherText")} onPress={() => setChoosing(true)} testId="own-other" />
      </div>
      {(other || (income && byItem && costs.items.length > 0)) && <div className="mt-3.5"><CostFields work={work} value={form} idPrefix="document-cost" onChange={(next) => change(next)} /></div>}
      {account === "" ? (
        <div className="mt-3.5 rounded-2xl bg-primary/10 p-3.5" data-testid="own-none"><b className="block leading-snug">{t("noneTitle")}</b><span className="text-sm leading-snug text-muted-foreground">{t("noneText")}</span></div>
      ) : (
        <>
          <h3 className="mb-2 mt-4 font-bold">{t("preview")}</h3>
          <ul className="grid gap-2.5">
            {[...goods].map(([code, names]) => {
              const stock = { code, name: code ? taken.names[code] ?? "" : "", lines: names.length > PREVIEWED ? [...names.slice(0, PREVIEWED), t("more", { count: names.length - PREVIEWED })] : names }
              return <EntryRow key={code ?? "none"} debit={income ? stock : named} credit={income ? named : stock} amount={<span className={income ? "" : "text-base font-semibold text-muted-foreground"}>{amount}</span>} testId="own-entry" />
            })}
          </ul>
        </>
      )}
      <p className="mt-3 text-sm leading-snug text-muted-foreground">{t("forBooks")}</p>
    </section>
  )
}
function Choice({ on, name, text, onPress, testId }: { on: boolean; name: string; text: string; onPress: () => void; testId: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPress} data-testid={testId}
      className={cn("flex min-h-14 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 px-3.5 py-2.5 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on && "border-primary bg-primary/10 hover:border-primary")}>
      <span className="min-w-0 flex-1"><b className="block leading-snug">{name}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{text}</span></span>
      {on && <Check className="size-5 shrink-0 text-orange-600" aria-hidden />}
    </button>
  )
}

type Taken = readonly [code: string | null | undefined, what?: "stock" | "income" | "expense" | "cost"]

/** «Счета в документе»: for the accountant, under the goods of the document written as text. */
export function DocumentAccountsBlock({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.accounts")
  const { card, kind, taken, accountsOpen, sums } = work
  if (!card || !accountsOpen || !card.lines.length || !taken.rows(card.lines[0].itemId)) return null
  const party = kind === "sale" ? "customer" : kind === "receipt" ? "supplier" : null
  const vat = card.lines.find((line) => line.vatRate === "18")
  const vatCode = vat && (kind === "sale" ? taken.rows(vat.itemId)?.saleVat : kind === "receipt" ? taken.rows(vat.itemId)?.inputVat : null)
  const money = (value: string) => (sums ? formatFigure(value, SCALE.money) : "")
  // Three numbers in a row say nothing by themselves: each stands under what it is for.
  const codes = (values: readonly Taken[]) => (
    <span className="flex flex-wrap gap-x-5 gap-y-2 @[34rem]:justify-end">
      {values.map(([code, what], index) => <span key={index}>{what && <span className="mb-0.5 block text-sm leading-tight text-muted-foreground">{t(`short.${what}`)}</span>}<AccountCode code={code ?? ""} name={code ? taken.names[code] : undefined} /></span>)}
    </span>
  )
  const row = (key: string, name: ReactNode, amount: string, accounts: readonly Taken[]) => (
    <li key={key} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3" data-testid={`accounts-of-${key}`}>
      <span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{name}</b>{amount && <span className="text-sm tabular-nums text-muted-foreground">{amount} ₼</span>}</span>{codes(accounts)}
    </li>
  )
  const inLines = card.costAccountsInLines
  return (
    <Block title={t("inDocument")} testId="document-accounts" className="@container" side={<Tag>{t("forBooks")}</Tag>}>
      <ul className="-mt-2 divide-y">
        {card.lines.slice(0, 20).map((line) => {
          const accounts = taken.rows(line.itemId)
          return row(String(line.lineNo), line.itemName, kind === "receipt" || kind === "sale" || kind === "surplus" || kind === "opening" ? money(line.amount) : "", [
            [line.account || accounts?.stock, "stock"], ...(kind === "sale" ? [[accounts?.income, "income"], [accounts?.expense, "expense"]] as const : []), ...(kind === "requisition" && inLines ? [[line.costAccount || taken.costs?.usual.account, "cost"]] as const : []),
          ])
        })}
        {card.lines.length > 20 && <li className="py-2.5 text-sm text-muted-foreground">{t("andMore", { count: card.lines.length - 20 })}</li>}
        {party && row("settlement", t(`settlement.${party}`), money(card.totals.total), [[taken.settlement?.[party]]])}
        {party && row("advance", t(`settlement.${party === "customer" ? "advanceIn" : "advanceOut"}`), "", [[taken.settlement?.[party === "customer" ? "advanceIn" : "advanceOut"]]])}
        {vat && vatCode !== undefined && party && row("vat", t(kind === "sale" ? "saleVat" : "inputVat"), money(card.totals.vat), [[vatCode]])}
        {kind === "requisition" && !inLines && row("cost", <>{t("costAccount")}{card.costItemName && <span className="block text-sm font-normal text-muted-foreground">{card.costItemName}</span>}</>, "", [[card.costAccount || taken.costs?.usual.account]])}
      </ul>
      <Link href="/accounting/settings/accounts" className="mt-2 inline-flex min-h-9 items-center font-semibold text-orange-800 hover:underline dark:text-orange-300" data-testid="accounts-from">{t("from")}</Link>
    </Block>
  )
}
