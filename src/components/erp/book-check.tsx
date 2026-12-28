"use client"

/**
 * «Сходится ли учёт?» (ERP card 045; rules D-5.10.7, D-5.10.8): what goods, money and debts say of themselves beside what their accounts say. The simple look names
 * what does not agree and by how much; «Таблица» is the report of the program with its three lines, its sections and its two flags.
 */
import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Check } from "lucide-react"
import { useAskedReport, type AskedReport } from "@/components/erp/asked-report"
import { Code, LedgerPage, LINK, monthText, OrganizationSelect, PeriodPills, Refused, useSome, Waiting } from "@/components/erp/ledger-parts"
import { REPORTS_PAGE } from "@/components/erp/ledger-state"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { ReportDay, ReportFrame } from "@/components/erp/report-frame"
import { BLOCK, LookSwitch, Picture, useLook } from "@/components/erp/work-parts"
import { bookCheckSheet, EVERY_BOOK, readBookChoice, writeBookChoice, type BookChoice, type BookReport } from "@/lib/erp/book-check-sheet"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { BOOK_SECTIONS, type BookSection } from "@/lib/erp/month-checks"
import type { NamedBookRow } from "@/lib/erp/month-checks-store"
import type { Words } from "@/lib/erp/report-sheet"
import { cn } from "@/lib/utils"

type Asked = BookChoice & { from: string; to: string; organization: string }
type Answer = BookReport & { today: string; organizations: { id: string; name: string }[] }
const readAsked = (params: URLSearchParams): Asked => ({ ...readBookChoice(params), from: params.get("from") ?? "", to: params.get("to") ?? "", organization: params.get(ORGANIZATION_PARAM) ?? "" })
const writeAsked = (asked: Asked) => new URLSearchParams({ ...(asked.from && { from: asked.from }), ...(asked.to && { to: asked.to }), ...(asked.organization && { [ORGANIZATION_PARAM]: asked.organization }), ...writeBookChoice(asked) }).toString()
const opened = (asked: Asked, answer: Answer): Asked => ({ ...asked, from: answer.from, to: answer.to, organization: answer.legalEntityId })
const PICTURE: Record<BookSection, string> = { money: "accounting/bank", goods: "stock", suppliers: "receive", customers: "sale" }
const units = (sum: string) => toUnits(sum, SCALE.money)
const size = (sum: string) => sum.replace("-", "")

export function BookCheckPage() {
  const [look, setLook] = useLook()
  const report = useAskedReport<Asked, Answer>({ path: "/reports/books", read: readAsked, write: writeAsked, opened, waits: false })
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  return look === "sheet" ? <Table report={report} looks={looks} /> : <Simple report={report} looks={looks} />
}

function Simple({ report, looks }: { report: AskedReport<Asked, Answer>; looks: ReactNode }) {
  const t = useTranslations("erpWork.bookCheck")
  const locale = useLocale()
  const { formed, failed, busy, go } = report
  const answer = formed?.answer ?? null
  const wrong = useMemo(() => (answer?.rows ?? []).filter((row) => row.differsAtEnd), [answer])
  const { some, more } = useSome(wrong, 8)
  return (
    <LedgerPage picture="chart" title={t("title")} text={answer && [monthText({ from: answer.from, to: answer.to }, locale), answer.legalEntityName].join(" · ")} guide="bookCheck" looks={looks} testId="book-check" busy={busy && answer !== null}
      controls={answer && formed && <div className="flex flex-wrap items-center gap-2.5"><PeriodPills today={answer.today} value={{ from: formed.asked.from, to: formed.asked.to }} onPick={(period) => go({ from: period.from ?? formed.asked.from, to: period.to })} /><OrganizationSelect organizations={answer.organizations} value={answer.legalEntityId} every={false} onPick={(organization) => go({ organization })} /></div>}>
      {failed && <Refused text={failed} />}
      {!answer ? !failed && <Waiting /> : <>
        <div className="grid gap-4 @[34rem]:grid-cols-2 @[64rem]:grid-cols-4">
          {BOOK_SECTIONS.map((section) => {
            const own = answer.rows.filter((row) => row.section === section), off = own.filter((row) => row.differsAtEnd)
            const apart = off.reduce((sum, row) => sum + units(size(row.difference.closing)), 0n)
            return (
              <section key={section} className={cn(BLOCK, "flex items-center gap-3.5")} data-testid={`books-${section}`} data-off={off.length || undefined}>
                <Picture name={PICTURE[section]} />
                <span className="min-w-0"><b className="block leading-snug">{t(`sections.${section}`)}</b>
                  {off.length ? <span className="block font-bold text-red-700 dark:text-red-300">{t("apart", { sum: manat(fromUnits(apart, SCALE.money)) })}</span> : own.length ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300"><Check className="size-4" aria-hidden /> {t("agrees")}</span> : <span className="text-muted-foreground">{t("nothing")}</span>}</span>
              </section>
            )
          })}
        </div>
        {answer.notReflected > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-destructive/40 bg-card p-4" role="status" data-testid="books-waiting"><span className="min-w-0 flex-1 basis-60 leading-snug">{t("notReflected", { count: answer.notReflected })}</span><Link href="/accounting/not-reflected" className={cn(LINK, "inline-flex min-h-8 items-center gap-1.5")}>{t("setAccounts")} <ArrowRight className="size-4" aria-hidden /></Link></div>
        )}
        <section className={BLOCK} data-testid="books-wrong">
          {wrong.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-emerald-600/12 px-4 py-10 text-center" data-testid="books-agree"><Picture name="documents/signed" /><b className="text-lg leading-tight">{t(answer.rows.length ? "allAgree" : "nothingYet")}</b></div>
          ) : <><h2 className="mb-3.5 text-xl font-extrabold leading-tight">{t("wrong")}</h2><ul className="grid gap-2.5">{some.map((row) => <Wrong key={`${row.role}|${row.objectId}`} row={row} />)}</ul>{more}</>}
        </section>
      </>}
    </LedgerPage>
  )
}

/** One object whose two books do not agree: both figures and what is between them. */
function Wrong({ row }: { row: NamedBookRow }) {
  const t = useTranslations("erpWork.bookCheck")
  const cell = (key: "own" | "accounts" | "between", sum: string, strong = false) => <span className="min-w-0"><span className="block text-sm text-muted-foreground">{t(key)}</span><b className={cn("whitespace-nowrap tabular-nums", strong ? cn("text-lg font-extrabold", GO) : "font-semibold")}>{figure(sum)}</b></span>
  return (
    <li className="grid gap-x-5 gap-y-3 rounded-2xl bg-primary/8 p-3.5 @[46rem]:grid-cols-[minmax(0,1fr)_22rem] @[46rem]:items-center" data-testid={`wrong-${row.objectId || "cash"}`}>
      <span className="flex min-w-0 items-center gap-3"><Picture name={PICTURE[row.section]} size="sm" /><span className="min-w-0"><b className="block break-words leading-snug">{row.name || t("cash")}</b><span className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">{t(`roles.${row.role}`)}{row.accounts.map((code) => <Code key={code}>{code}</Code>)}</span></span></span>
      <span className="grid grid-cols-3 gap-3">{cell("own", row.book.closing)}{cell("accounts", row.entries.closing)}{cell("between", row.difference.closing, true)}</span>
    </li>
  )
}

const SELECT = "h-9 max-w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
function Table({ report, looks }: { report: AskedReport<Asked, Answer>; looks: ReactNode }) {
  const t = useTranslations("erpReports")
  const { formed } = report
  // The head begins with what is on the screen; whatever is formed anew begins it anew.
  return <Head key={formed ? writeAsked(formed.asked) : ""} report={report} looks={looks} t={t as unknown as Words} />
}
function Head({ report, looks, t }: { report: AskedReport<Asked, Answer>; looks: ReactNode; t: Words }) {
  const locale = useLocale()
  const { formed, busy, failed, go } = report
  const answer = formed?.answer ?? null
  const [draft, setDraft] = useState<Asked>(formed?.asked ?? { ...EVERY_BOOK, from: "", to: "", organization: "" })
  const sheet = useMemo(() => (formed ? bookCheckSheet(formed.answer, formed.asked, t, locale) : null), [formed, t, locale])
  const put = (patch: Partial<Asked>) => setDraft({ ...draft, ...patch })
  const accounts = [...new Set((answer?.rows ?? []).flatMap((row) => (!draft.section || row.section === draft.section ? row.accounts : [])))].sort()
  const flag = (key: "turnovers" | "balances") => <label className="inline-flex min-h-9 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={draft[key]} onChange={(event) => put({ [key]: event.target.checked })} className="size-4 accent-primary" data-testid={`books-${key}`} /> {t(`books.${key}`)}</label>
  return (
    <ReportFrame title={t("names.books")} back={{ href: REPORTS_PAGE, label: t("allReports") }} looks={looks} sheet={sheet} busy={busy} failed={failed} stale={formed !== null && writeAsked(draft) !== writeAsked(formed.asked)}
      ready={draft.from !== "" && draft.to !== "" && draft.from <= draft.to} onForm={() => go(draft)} fileHref={formed ? `/api/v1/accounting/reports/books/export?${writeAsked(formed.asked)}` : null}
      period={<>
        <ReportDay id="report-from" label={t("period")} value={draft.from} onChange={(from) => put({ from })} /><ReportDay id="report-to" label="–" value={draft.to} onChange={(to) => put({ to })} />
        <label className="inline-flex items-center gap-2 text-sm font-medium">{t("books.organization")}<select value={draft.organization} onChange={(event) => put({ organization: event.target.value })} className={SELECT} data-testid="books-organization">{(answer?.organizations ?? []).map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>
        <label className="inline-flex items-center gap-2 text-sm font-medium">{t("books.section")}<select value={draft.section} onChange={(event) => put({ section: event.target.value as BookSection | "", account: "" })} className={SELECT} data-testid="books-section"><option value="">{t("books.every")}</option>{BOOK_SECTIONS.map((one) => <option key={one} value={one}>{t(`books.sections.${one}`)}</option>)}</select></label>
        <label className="inline-flex items-center gap-2 text-sm font-medium">{t("books.account")}<select value={draft.account} onChange={(event) => put({ account: event.target.value })} className={SELECT} data-testid="books-account"><option value="">{t("books.every")}</option>{accounts.map((one) => <option key={one} value={one}>{one}</option>)}</select></label>
        {flag("turnovers")}{flag("balances")}
      </>}
      above={answer && answer.notReflected > 0 && <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive" role="status" data-testid="books-not-reflected">{t("books.notReflected")} <Link href="/accounting/not-reflected" className="underline">{t("books.setAccounts")}</Link></p>} />
  )
}
