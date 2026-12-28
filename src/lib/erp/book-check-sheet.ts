/**
 * «Сверка данных оперативного и бухгалтерского учета» as a sheet (ERP card 045, rules D-5.10.7, D-5.10.8): by each account and object three lines — the book, the
 * entries, the difference — and what was written by hand apart. One sheet for the screen, «Печать» and the file.
 */
import { SCALE } from "@/lib/erp/document-math"
import { BOOK_SECTIONS, type BookFigures, type BookSection } from "@/lib/erp/month-checks"
import type { NamedBookRow } from "@/lib/erp/month-checks-store"
import { periodText, type Sheet, type SheetCell, type SheetRow, type Words } from "@/lib/erp/report-sheet"

/** «Раздел учета», «Счет регл. учета», «Показать отклонения по оборотам», «Показать отклонения по остаткам». */
export interface BookChoice { section: BookSection | ""; account: string; turnovers: boolean; balances: boolean }
export const EVERY_BOOK: BookChoice = { section: "", account: "", turnovers: false, balances: false }
export interface BookReport { from: string; to: string; legalEntityId: string; legalEntityName: string; rows: NamedBookRow[]; notReflected: number }

export function readBookChoice(params: URLSearchParams): BookChoice {
  const section = params.get("section") as BookSection
  const account = params.get("account") ?? ""
  return { section: BOOK_SECTIONS.includes(section) ? section : "", account: /^[\d.]{1,20}$/.test(account) ? account : "", turnovers: params.get("turnovers") === "1", balances: params.get("balances") === "1" }
}
export const writeBookChoice = (choice: BookChoice): Record<string, string> => ({ ...(choice.section && { section: choice.section }), ...(choice.account && { account: choice.account }), ...(choice.turnovers && { turnovers: "1" }), ...(choice.balances && { balances: "1" }) })
/** Either flag alone, or both: a row that differs by any of what was asked. */
export const chosenBooks = (rows: readonly NamedBookRow[], choice: BookChoice) => rows.filter((row) => (!choice.section || row.section === choice.section) && (!choice.account || row.accounts.includes(choice.account))
  && ((!choice.turnovers && !choice.balances) || (choice.turnovers && row.differsInPeriod) || (choice.balances && row.differsAtEnd)))

export function bookCheckSheet(report: BookReport, choice: BookChoice, t: Words, locale: string): Sheet {
  const rows = chosenBooks(report.rows, choice)
  const sums = (of: BookFigures): SheetCell[] => [of.opening, of.came, of.went, of.closing].map((figure) => ({ figure, scale: SCALE.money }))
  const lines = (row: NamedBookRow): SheetRow[] => {
    const key = `${row.role}|${row.objectId}`
    return [
      { key: `${key}|book`, level: 2, cells: [row.accounts.join(", ") || t("noAccount"), row.name || t(row.section === "money" && !row.objectId ? "books.cash" : "noValue"), t("books.book"), ...sums(row.book)] },
      { key: `${key}|entries`, level: 2, cells: ["", "", t("books.entries"), ...sums(row.entries)] },
      { key: `${key}|difference`, level: 2, total: true, cells: ["", "", t("books.difference"), ...sums(row.difference)] },
      ...(row.manual ? [{ key: `${key}|manual`, level: 2, cells: ["", "", t("books.manual"), ...sums(row.manual)] }] : []),
    ]
  }
  return {
    title: t("titles.books", { period: periodText({ from: report.from, to: report.to }, locale) }),
    lines: [t("chosen.organization", { name: report.legalEntityName }), ...(choice.section ? [`${t("books.section")}: ${t(`books.sections.${choice.section}`)}`] : []), ...(choice.account ? [`${t("books.account")}: ${choice.account}`] : []), ...(choice.turnovers ? [t("books.turnovers")] : []), ...(choice.balances ? [t("books.balances")] : [])],
    columns: [
      { key: "account", label: t("books.account") }, { key: "object", label: t("books.object") }, { key: "figure", label: t("books.figure") },
      { key: "opening", label: t("books.opening"), right: true }, { key: "came", label: t("books.came"), right: true }, { key: "went", label: t("books.went"), right: true }, { key: "closing", label: t("books.closing"), right: true },
    ],
    rows: BOOK_SECTIONS.flatMap((section): SheetRow[] => {
      const own = rows.filter((row) => row.section === section)
      return own.length ? [{ key: section, level: 0, cells: [t(`books.sections.${section}`), "", "", "", "", "", ""] }, ...own.flatMap(lines)] : []
    }),
  }
}
