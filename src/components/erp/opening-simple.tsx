"use client"

/** «Bankda və kassada», «Büdcəyə borc», «Hələ əvəzləşməmiş ƏDV» in the simple look (ERP card 042; rules A-81, A-83, A-84). */
import type { ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { CurrencySums, CurrencyTags, RateChange, RateNote } from "@/components/erp/opening-currency"
import { usePaperName } from "@/components/erp/opening-debts"
import { BackToOpening, Failed, Next, Page, SectionFoot, SectionHead, StateTag, unbroken, useWholeDay, Waiting, Writes } from "@/components/erp/opening-parts"
import { newRow, sectionPage, useSectionStart, type DraftRow, type OpeningWork } from "@/components/erp/opening-state"
import { GO, manat } from "@/components/erp/payment-parts"
import { isSum, readSum } from "@/components/erp/payment-state"
import { Badge, BLOCK, Picture, Segments, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { shortAccount } from "@/lib/erp/bank-accounts"
import { ADVANCES_VAT_ACCOUNT, BUDGET_ACCOUNT, HELPER_ACCOUNT, totalOf } from "@/lib/erp/opening-balances"
import type { ShownLine } from "@/lib/erp/opening-balances-store"
import { cn } from "@/lib/utils"

const LAY = "grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]"
const Total = ({ name, sum }: { name: string; sum: string }) => <><span className="text-muted-foreground">{name}</span><b className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="total-sum">{manat(sum)}</b></>

/** One line of a sum: the place, and how much is there. */
function PlaceRow({ picture, from = "accounting", name, text, value, disabled, invalid, onType, testId }: { picture: string; from?: PictureFolder; name: string; text: string; value: string; disabled: boolean; invalid: string; onType: (text: string) => void; testId: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5" data-testid={testId}>
      <Picture name={picture} from={from} /><span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{name}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{text}</span></span>
      <span className="w-full sm:w-44"><Input value={value} inputMode="decimal" maxLength={20} placeholder="0,00" autoComplete="off" disabled={disabled} aria-label={name} onChange={(event) => onType(event.target.value)} className={cn("h-11 rounded-xl text-right font-bold tabular-nums", invalid && PROBLEM_FIELD)} data-testid={`${testId}-sum`} />{invalid && <FieldProblem text={invalid} testId={`problem-${testId}`} />}</span>
    </li>
  )
}

/** Every one of our accounts and the cash desk stand there by themselves: a person only writes how much was on each. */
export function OpeningMoney({ work, looks, onSaved }: { work: OpeningWork; looks: ReactNode; onSaved: () => void }) {
  const t = useTranslations("erpWork.opening.money")
  const wholeDay = useWholeDay()
  const { choice, rows, editable, totals } = work
  const rowOf = (place: "cash" | "bank", bankAccountId: string | null) => rows.find((row) => row.place === place && row.bankAccountId === bankAccountId)
  const type = (place: "cash" | "bank", bankAccountId: string | null, text: string) => {
    const row = rowOf(place, bankAccountId)
    if (!text.trim()) { if (row) work.remove(row.key) } else if (row) work.change(row.key, { amount: text }); else work.add(newRow("money", { place, bankAccountId, amount: text }))
  }
  const foreign = choice.bankAccounts.filter((one) => one.currency)
  /** An account in currency: how much is on it, and its manats. Its row appears with the first number. */
  const inCurrency = (one: (typeof foreign)[number]) => {
    const row = rowOf("bank", one.id) ?? newRow("money", { key: `account-${one.id}`, bankAccountId: one.id, currency: one.currency }), there = rows.includes(row)
    const typing = (text: string) => { if (!there) work.add({ ...row, currencyAmount: text }); else if (!text.trim()) work.remove(row.key); else work.typeCurrency(row, text) }
    return (
      <li key={one.id} className="flex flex-wrap items-start gap-x-4 gap-y-2.5 py-3.5" data-testid={`bank-${one.id}`}>
        <Picture name="bank" from="accounting" /><span className="min-w-0 flex-1 basis-36"><b className="block break-words leading-snug">{one.name || t("bank")}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[one.currency, shortAccount(one.number)].filter(Boolean).join(" · ")}</span></span>
        <CurrencySums work={work} row={row} id={`account-${one.id}`} label={t("onAccount")} disabled={!editable} onCurrency={typing} className="w-full sm:w-[22rem]" />
        <RateNote work={work} row={row} className="w-full sm:ml-17 sm:w-[calc(100%-4.25rem)]" />
      </li>
    )
  }
  const line = (place: "cash" | "bank", bankAccountId: string | null, name: string, text: string, picture: string) => {
    const row = rowOf(place, bankAccountId)
    const wrong = row ? work.wrongOf(row.key, "amount") : null
    return <PlaceRow key={bankAccountId ?? "cash"} picture={picture} name={name} text={text} value={row?.amount ?? ""} disabled={!editable} invalid={wrong ? t(wrong.problem === "number" ? "problems.number" : "problems.amount") : ""} onType={(typing) => type(place, bankAccountId, typing)} testId={bankAccountId ? `bank-${bankAccountId}` : "cash"} />
  }
  const sumOf = (kind: "cash" | "settlement" | "vat_deposit") => totalOf(rows.filter((row) => (kind === "cash" ? row.place === "cash" : row.place === "bank" && !row.currency && (choice.bankAccounts.find((one) => one.id === row.bankAccountId)?.kind === "vat_deposit") === (kind === "vat_deposit"))).map((row) => readSum(row.amount) ?? "0"))
  const codeOf = (deposit: boolean) => { const one = choice.bankAccounts.find((account) => !account.currency && (account.kind === "vat_deposit") === deposit); return one ? choice.bankAccountCodes[one.id] ?? "" : "" }
  return (
    <Page>
      <BackToOpening organization={work.legalEntityId} />
      <div className={LAY}>
        <section className={cn(BLOCK, "space-y-4")} data-testid="opening-money">
          <SectionHead picture="bank" from="accounting" title={t("title")} text={`${wholeDay(work.openingOn)} · ${t("text")}`} looks={looks} tag={<StateTag work={work} />} guide="openingMoney" />
          {foreign.length > 0 && <p className="text-sm leading-snug text-muted-foreground" data-testid="currency-hint">{t("byRate")}</p>}
          <ul className="divide-y border-t">{choice.bankAccounts.map((one) => one.currency ? inCurrency(one) : line("bank", one.id, one.name || t("bank"), [t(one.kind === "vat_deposit" ? "deposit" : "account"), shortAccount(one.number)].filter(Boolean).join(" · "), one.kind === "vat_deposit" ? "vatacc" : "bank"))}{line("cash", null, t("cash"), t("cashText"), "cash")}</ul>
          <p className="text-sm text-muted-foreground">{t(choice.bankAccounts.length ? "more" : "none")} <Link href="/accounting/settings/money" className={cn("font-semibold hover:underline", GO)} data-testid="money-accounts">{t("addAccount")}</Link></p>
          <SectionFoot work={work} onSaved={onSaved} label={isSum(totals.all) ? t("post", { sum: unbroken(manat(totals.all)) }) : t("postPlain")} total={<><Total name={t("total")} sum={totals.all} /><CurrencyTags lines={work.lines} /></>} />
        </section>
        <div className="grid gap-4">
          <RateChange work={work} nameOf={(row) => choice.bankAccounts.find((one) => one.id === row.bankAccountId)?.name || t("bank")} />
          <Next steps={[{ id: "journal", picture: "bank", from: "accounting", name: t("next.journal"), text: t("next.journalText") }, { id: "check", picture: "count", name: t("next.check"), text: t("next.checkText") }]} />
          <Writes rows={[{ id: "bank", name: t("writes.bank"), sum: sumOf("settlement"), debit: codeOf(false), credit: HELPER_ACCOUNT }, { id: "currency", name: t("writes.currency"), sum: totalOf(work.lines.filter((one) => one.currency).map((one) => one.amount)), debit: choice.bankAccountCodes[foreign[0]?.id ?? ""] ?? "", credit: HELPER_ACCOUNT }, { id: "deposit", name: t("writes.deposit"), sum: sumOf("vat_deposit"), debit: codeOf(true), credit: HELPER_ACCOUNT }, { id: "cash", name: t("writes.cash"), sum: sumOf("cash"), debit: choice.accounts.cash, credit: HELPER_ACCOUNT }]} />
        </div>
      </div>
    </Page>
  )
}

/** The VAT of the months before that is not paid yet, or paid over: one sum, and which way it stands. */
export function OpeningBudget({ work, looks, onSaved }: { work: OpeningWork; looks: ReactNode; onSaved: () => void }) {
  const t = useTranslations("erpWork.opening.budget")
  const wholeDay = useWholeDay()
  const { rows, editable, totals } = work
  const row: DraftRow | undefined = rows[0]
  const way = row?.place === "overpaid" ? "overpaid" : "owed"
  const wrong = row ? work.wrongOf(row.key, "amount") : null
  const change = (next: Partial<DraftRow>) => { if (row) work.change(row.key, next); else work.add(newRow("budget", next)) }
  // Interest and fines are rows of the table: here they are only said.
  const others = rows.length > 1
  return (
    <Page>
      <BackToOpening organization={work.legalEntityId} />
      <div className={LAY}>
        <section className={cn(BLOCK, "space-y-5")} data-testid="opening-budget">
          <SectionHead picture="tax" from="accounting" title={t("title")} text={`${wholeDay(work.openingOn)} · ${t("text")}`} looks={looks} tag={<StateTag work={work} />} guide="openingBudget" />
          <div className="space-y-3"><Segments options={[{ key: "owed", name: t("owed") }, { key: "overpaid", name: t("overpaid") }]} value={way} onPick={(next) => { if (editable) change({ place: next }) }} label={t("which")} testId="budget-way" />
            <p className="text-sm leading-snug text-muted-foreground">{t(way === "owed" ? "owedText" : "overpaidText")}</p></div>
          <div className="max-w-xs"><label htmlFor="budget-sum" className="text-sm font-semibold">{t("sum")}</label><Input id="budget-sum" value={row?.amount ?? ""} inputMode="decimal" maxLength={20} placeholder="0,00" autoComplete="off" disabled={!editable} onChange={(event) => change({ amount: event.target.value })} className={cn("mt-1.5 h-14 rounded-2xl text-right text-2xl font-extrabold tabular-nums md:text-2xl", wrong && PROBLEM_FIELD)} data-testid="budget-sum" />{wrong && <FieldProblem text={t(wrong.problem === "number" ? "problems.number" : "problems.amount")} testId="problem-amount" />}</div>
          {others && <p className="rounded-2xl bg-muted/60 p-3.5 text-sm" data-testid="budget-others">{t("others", { count: rows.length - 1 })}</p>}
          <SectionFoot work={work} onSaved={onSaved} label={isSum(totals.all) ? t("post", { sum: unbroken(manat(totals.all)) }) : t("postPlain")} total={<Total name={t(way)} sum={totals.all} />} />
        </section>
        <div className="grid gap-4">
          <Next steps={[{ id: "month", picture: "vat", name: t("next.month"), text: t("next.monthText") }, { id: "pay", picture: "pay", from: "accounting", name: t("next.pay"), text: t("next.payText") }]} />
          <Writes rows={[{ id: "budget", name: t(way), sum: totals.all, ...(way === "owed" ? { debit: HELPER_ACCOUNT, credit: BUDGET_ACCOUNT } : { debit: BUDGET_ACCOUNT, credit: HELPER_ACCOUNT }) }]} />
        </div>
      </div>
    </Page>
  )
}

/** The VAT that waits, told: of the invoices of suppliers and of the advances of buyers. It is written with the debts; its own table is in the other look. */
export function OpeningVat({ work, looks, card }: { work: OpeningWork; looks: ReactNode; card: string }) {
  const t = useTranslations("erpWork.opening.vat")
  const wholeDay = useWholeDay()
  const paper = usePaperName(work.openingOn)
  const other = useSectionStart(work.section === "vat" ? "advances_vat" : "vat", work.legalEntityId)
  if (!other.start) return <Page><BackToOpening organization={work.legalEntityId} />{other.failed ? <Failed text={other.failed.text} /> : <Waiting />}</Page>
  const [input, advances] = work.section === "vat" ? [work.document, other.start.document] : [other.start.document, work.document]
  const list = (lines: readonly ShownLine[], kind: "debt" | "advance") => (
    <ul className="divide-y border-t">{lines.map((line, index) => (
      <li key={`${line.settlementDocumentId}-${index}`} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5", card && card === line.settlementDocumentId && "-mx-2 rounded-2xl bg-primary/8 px-2")} data-testid="vat-row" data-card={line.settlementDocumentId ?? undefined}>
        <Badge name={line.counterpartyName || "?"} /><span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{line.counterpartyName}</b><span className="block break-words text-sm text-muted-foreground">{paper({ ...line, debtKind: kind })}</span></span><b className="whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(line.vat)}</b>
      </li>
    ))}</ul>
  )
  const part = (id: "input" | "advances", lines: readonly ShownLine[], total: string, section: "suppliers" | "customers") => (
    <div className="space-y-2.5" data-testid={`vat-${id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="text-xl font-extrabold leading-tight">{t(`${id}.title`)}</h2>{lines.length > 0 && <b className="whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(total)}</b>}</div>
      <p className="text-sm leading-snug text-muted-foreground">{t(`${id}.${lines.length ? "text" : "none"}`)}</p>
      {lines.length > 0 && list(lines, id === "input" ? "debt" : "advance")}
      <Button asChild variant="outline" className="min-h-11"><Link href={sectionPage(section, work.legalEntityId)} data-testid={`vat-open-${section}`}>{t(`${id}.open`)}</Link></Button>
    </div>
  )
  const byAccount = [...new Set(input.lines.map((line) => line.vatAccount ?? ""))]
  return (
    <Page>
      <BackToOpening organization={work.legalEntityId} />
      <div className={LAY}>
        <section className={cn(BLOCK, "space-y-6")} data-testid="opening-vat">
          <SectionHead picture="vat" title={t("title")} text={`${wholeDay(work.openingOn)} · ${t("text")}`} looks={looks} guide="openingVat" />
          {part("input", input.lines, input.total, "suppliers")}{part("advances", advances.lines, advances.total, "customers")}
        </section>
        <div className="grid gap-4">
          <Next steps={[{ id: "month", picture: "vat", name: t("next.month"), text: t("next.monthText") }, { id: "sale", picture: "sale", name: t("next.sale"), text: t("next.saleText") }]} />
          <Writes rows={[...byAccount.map((account) => ({ id: `input-${account}`, name: t("writes.input"), sum: totalOf(input.lines.filter((line) => (line.vatAccount ?? "") === account).map((line) => line.vat)), debit: account, credit: HELPER_ACCOUNT })), { id: "advances", name: t("writes.advances"), sum: advances.total, debit: ADVANCES_VAT_ACCOUNT, credit: HELPER_ACCOUNT }]} />
        </div>
      </div>
    </Page>
  )
}
