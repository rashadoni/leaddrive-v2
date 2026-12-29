"use client"

/**
 * What is looked at before a month is closed (ERP card 045; rules D-5.10–D-5.11, D-5.15, E-09; the owner's pictures docs/mockups/erp-month-close): each check
 * says what was found, how much, and has one button to where it is put right. «Таблица» has the same in the order and the words of the program.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { CountedElsewhere } from "@/components/erp/profit-counted"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Block, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES, MONTH_CLOSE_PAGE, ofAccounting, OUTPUT_COST_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { fineOf, hotFirst, type CheckDocument, type CheckState, type MonthCheck, type MonthCheckKey } from "@/lib/erp/month-checks"
import type { MonthClose } from "@/lib/erp/month-close-store"
import { lastDayOf } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

export const MONTH_MONEY_PAGE = `${MONTH_CLOSE_PAGE}/money`
export const BOOK_CHECK_PAGE = "/accounting/reports/books"
const PICTURE: Record<MonthCheckKey, string> = { drafts: "draft", negative: "negative", eqaime: "eqaime", money: "accounting/bank", accounts: "manual", books: "chart", vat: "vat", returns: "accounting/refund", output: "production" }
type Of = Pick<MonthClose, "legalEntityId" | "month" | "countsProfit">
const address = (page: string, words: Record<string, string>) => `${page}?${new URLSearchParams(words)}`
/** Where a check is put right; null — the documents themselves are opened under it. */
function pageOf(key: MonthCheckKey, of: Of): string | null {
  const organization = { [ORGANIZATION_PARAM]: of.legalEntityId }
  if (key === "negative") return address("/warehouse/reports/negative", organization)
  if (key === "eqaime") return address("/accounting/eqaime", organization)
  if (key === "money") return address(MONTH_MONEY_PAGE, { ...organization, month: of.month })
  if (key === "accounts") return "/accounting/not-reflected"
  if (key === "books") return address(BOOK_CHECK_PAGE, { from: `${of.month}-01`, to: lastDayOf(of.month), ...organization })
  if (key === "vat") return address("/accounting/vat", { ...organization, month: of.month })
  if (key === "output") return address(OUTPUT_COST_PAGE, { ...organization, month: of.month })
  return null
}
const HOT: Record<Exclude<CheckState, "fine">, string> = { look: "bg-primary/8", stops: "bg-destructive/8", error: "bg-destructive/8" }
const NUMBER: Record<CheckState, string> = { fine: "", look: "", stops: "text-red-700 dark:text-red-300", error: "text-red-700 dark:text-red-300" }

/** What is said of a check, and its number: the count, or the money where it is one sum. */
function useSaying(of: Of, now: string) {
  const t = useTranslations("erpWork.monthClose.checks")
  const word = useMonthWords(now)
  const { day } = useDays(now.slice(0, 10), true)
  /** Up to three things are found there, each in a sentence of its own. */
  const sayOutput = (one: MonthCheck) => {
    const bare = one.count - one.names.length - (one.sum === null ? 0 : 1), groups = one.names.filter(Boolean)
    return [
      ...(bare > 0 ? [t("output.materials", { count: bare })] : []), ...(groups.length ? [t("output.idle", { names: groups.join(", ") })] : []),
      ...(one.names.includes("") ? [t("output.idleAll")] : []), ...(one.sum === null ? [] : [t("output.others", { sum: manat(one.sum) })]),
    ].join(". ")
  }
  return (one: MonthCheck): { name: string; text: string; number: string } => {
    const named = { month: word(of.month, "name"), since: word(of.month, "from"), ofFirst: word(of.month, "of", true) }
    const count = String(one.count)
    if (one.state === "fine") return { name: t(`${one.key}.name`, named), text: t(`${one.key}.fine`, { sum: one.sum === null ? "" : manat(one.sum), some: one.sum === null ? 0 : 1 }), number: "" }
    if (one.key === "money") {
      if (one.sum === null) return { name: t("money.unsaid"), text: t("money.unsaidText"), number: count }
      if (one.count > 1) return { name: t("money.look"), text: t("money.many", { count: one.count }), number: count }
      const less = toUnits(one.sum, SCALE.money)
      const size = fromUnits(less < 0n ? -less : less, SCALE.money)
      return { name: t("money.look"), text: t(less > 0n ? "money.less" : "money.more", { sum: manat(size) }), number: `${less > 0n ? "− " : "+ "}${figure(size)}` }
    }
    const [first, second] = one.names
    const text = one.key === "negative" ? t("negative.look", { names: [first, second].filter(Boolean).join(", "), more: Math.max(0, one.count - 2) })
      : one.key === "eqaime" ? t(one.day !== null && one.day < now.slice(0, 10) ? "eqaime.late" : "eqaime.look", { day: one.day ? day(one.day) : "" })
        : one.key === "output" ? sayOutput(one) : one.key === "returns" ? t("returns.look", { day: one.day ? day(one.day) : "" })
          : t(`${one.key}.look`, { ...named, count: one.count })
    return { name: t(`${one.key}.${one.key === "accounts" ? "bad" : "name"}`, named), text, number: one.key === "vat" || one.key === "books" ? figure(one.sum ?? "0") : count }
  }
}

/** The documents a check found, each opened by itself. */
function Found({ documents, count, now }: { documents: readonly CheckDocument[]; count: number; now: string }) {
  const t = useTranslations("erpWork.monthClose")
  const kinds = useTranslations("erpDocuments.kinds")
  const modules = useOrgModules()
  const { day } = useDays(now.slice(0, 10), true)
  return (
    <ul className="mt-3 grid gap-2" data-testid="check-documents">
      {documents.map((one) => (
        <li key={one.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl bg-card px-3.5 py-2.5">
          <div className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{t("problem", { kind: kinds(one.kind), number: one.number, day: day(one.date) })}</b>{one.counterpartyName && <span className="block break-words text-sm leading-snug text-muted-foreground">{one.counterpartyName}</span>}</div>
          {(modules.has("warehouse") || ofAccounting(one.kind)) && <Button asChild variant="outline" className="min-h-10 bg-card"><Link href={`${BOOK_PAGES[one.kind]}/${one.id}`}>{t("open")}</Link></Button>}
        </li>
      ))}
      {count > documents.length && <li className="px-3.5 text-sm text-muted-foreground">{t("checks.rest", { count: count - documents.length })}</li>}
    </ul>
  )
}

export function MonthChecks({ checks, month, now, title }: { checks: readonly MonthCheck[]; month: Of; now: string; title: string }) {
  const t = useTranslations("erpWork.monthClose")
  const [open, setOpen] = useState<MonthCheckKey | null>(null)
  const say = useSaying(month, now)
  const modules = useOrgModules()
  return (
    <Block title={title} className="min-w-0" testId="month-checks">
      <ul className="grid gap-1.5">
        {hotFirst(checks).map((one) => {
          const { name, text, number } = say(one)
          // Reports without a material are opened themselves, when nothing else is found beside them.
          const page = (one.key === "negative" && !modules.has("warehouse")) || (one.key === "output" && one.count === one.documents.length && one.count > 0) ? null : pageOf(one.key, month)
          const single = one.count === 1 && one.documents.length === 1 && page === null ? one.documents[0] : null
          const there = single && (modules.has("warehouse") || ofAccounting(single.kind)) ? `${BOOK_PAGES[single.kind]}/${single.id}` : page
          const button = t(`checks.${one.key}.do`)
          return (
            <li key={one.key} data-testid={`check-${one.key}`} data-state={one.state} className={cn("rounded-2xl px-3 py-2.5", one.state === "fine" ? "" : HOT[one.state])}>
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
                <Picture name={PICTURE[one.key]} size="sm" />
                <div className={cn("min-w-0 flex-1", one.state === "fine" ? "basis-0" : "basis-40")}>
                  <p className="break-words font-bold leading-snug">{one.state === "fine" && page ? <Link href={page} className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{name}</Link> : name}</p>
                  <p className="break-words text-sm leading-snug text-muted-foreground">{text}</p>
                </div>
                {one.state === "fine" ? <Tag tone="good">{t("checks.fine")}</Tag> : (
                  <span className="flex items-center gap-3.5 max-sm:w-full max-sm:justify-between max-sm:pl-[3.4rem]">
                    <b className={cn("whitespace-nowrap text-xl font-extrabold tabular-nums", NUMBER[one.state])} data-testid={`check-number-${one.key}`}>{number}</b>
                    {there
                      ? <Button asChild variant="outline" className="min-h-11 min-w-28 bg-card"><Link href={there} data-testid={`check-go-${one.key}`}>{button}</Link></Button>
                      : one.documents.length > 0 && <Button variant="outline" aria-expanded={open === one.key} className="min-h-11 min-w-28 bg-card" onClick={() => setOpen((before) => (before === one.key ? null : one.key))} data-testid={`check-go-${one.key}`}>{open === one.key ? t("checks.hide") : button}</Button>}
                  </span>
                )}
              </div>
              {open === one.key && !there && <Found documents={one.documents} count={one.count} now={now} />}
            </li>
          )
        })}
      </ul>
      {!month.countsProfit && <CountedElsewhere month={month} className="mt-3 rounded-2xl bg-muted/60 px-4 py-3" />}
    </Block>
  )
}

/** «В порядке 4 проверки из 7»: one piece of the bar for each. */
export function ChecksBar({ checks }: { checks: readonly MonthCheck[] }) {
  const t = useTranslations("erpWork.monthClose.checks")
  const weight = { fine: 0, look: 1, error: 2, stops: 2 }
  return (
    <div className="mt-3" data-testid="checks-bar">
      <p className="text-sm font-semibold">{t("count", { fine: fineOf(checks), all: checks.length })}</p>
      <span className="mt-1.5 flex gap-1" aria-hidden>{[...checks].sort((a, b) => weight[a.state] - weight[b.state]).map((one) => <span key={one.key} className={cn("h-2.5 flex-1 rounded-full", one.state === "fine" ? "bg-emerald-600" : one.state === "look" ? "bg-primary" : "bg-destructive")} />)}</span>
    </div>
  )
}

const DOT: Record<CheckState, string> = { fine: "bg-emerald-600", look: "bg-primary", stops: "bg-destructive", error: "bg-destructive" }
/** «Данные операции требуется выполнить вручную»: the checks in the order of the rule, in the words of the program. */
export function ChecksSheet({ checks, month, now }: { checks: readonly MonthCheck[]; month: Of; now: string }) {
  const s = useTranslations("erpWork.monthClose.checks.sheet")
  const [open, setOpen] = useState<MonthCheckKey | null>(null)
  const { day } = useDays(now.slice(0, 10), true)
  const modules = useOrgModules()
  const row = (one: MonthCheck, more: ReactNode) => (
    <li key={one.key} data-testid={`sheet-check-${one.key}`} data-state={one.state} className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={cn("inline-block size-2.5 shrink-0 rounded-full", DOT[one.state])} aria-hidden />
        <span className={cn("min-w-0 flex-1 basis-64 leading-snug", one.state !== "fine" && "font-semibold")}>{s(`names.${one.key}`, { count: one.count })}{one.sum !== null && <span className="tabular-nums text-muted-foreground"> · {figure(one.sum)}</span>}{one.day && <span className="text-muted-foreground"> · {s("until", { day: day(one.day) })}</span>}</span>
        {more}
      </div>
      {open === one.key && <Found documents={one.documents} count={one.count} now={now} />}
    </li>
  )
  return (
    <section className="rounded-xl border bg-card" data-testid="sheet-checks">
      <h2 className="border-b px-4 py-3 font-semibold">{s("title")}</h2>
      <ul className="divide-y">
        {checks.map((one) => {
          const page = one.key === "negative" && !modules.has("warehouse") ? null : pageOf(one.key, month)
          return row(one, <>
            {one.documents.length > 0 && <button type="button" aria-expanded={open === one.key} onClick={() => setOpen((before) => (before === one.key ? null : one.key))} className={cn("min-h-8 text-sm font-semibold hover:underline", GO)} data-testid={`sheet-more-${one.key}`}>{s("more")}</button>}
            {page && <Button asChild variant="outline" size="sm" className="bg-card"><Link href={page} data-testid={`sheet-go-${one.key}`}>{s(`do.${one.key}`)}</Link></Button>}
          </>)
        })}
      </ul>
    </section>
  )
}
