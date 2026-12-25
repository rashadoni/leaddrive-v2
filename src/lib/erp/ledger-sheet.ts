/**
 * The reports of the accountant as sheets (ERP card 028; rules D-7.2–D-7.7, D-7.11): the title with the period, the
 * organization and the choice under it, the columns as the program names them. The same sheet stands on the screen, in
 * «Печать» and in the file. Two floors of a row — «Сумма» and «Кол.» — are two rows here.
 */
import { SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { contentWord } from "@/lib/erp/entry-analytics"
import type { BookEntry, EntryKind, NamedAbout } from "@/lib/erp/entries-store"
import { columnsOf, sided, type AnalysisRow, type Columns, type Figures, type ReportFilter, type ReportRow, type RowSubject } from "@/lib/erp/ledger-reports"
import type { LedgerReportData } from "@/lib/erp/ledger-reports-store"
import type { AboutDocument } from "@/lib/erp/operation-about-store"
import { periodText, type Sheet, type SheetCell, type SheetColumn, type SheetRow, type Words } from "@/lib/erp/report-sheet"

/** The words of the reports and the names of the analytics (`erpChart.subkonto`), in the reader's language. */
export interface LedgerWords { t: Words; about: (kind: string) => string }
/** What a figure is made of: the same account and period, told by the value it stands at (rule D-7.8). */
export interface Drill { account: string; filters: ReportFilter[] }
export interface LedgerSheetRow extends SheetRow { drill?: Drill }
export interface LedgerSheet extends Sheet { rows: LedgerSheetRow[] }

export const paperText = (one: Pick<AboutDocument, "kind" | "number" | "date">, reversal: boolean, { t }: LedgerWords) =>
  t("document", { kind: t(`kinds.${one.kind === "operation" && !reversal ? "manual" : one.kind}`), number: one.number, date: documentDateText(one.date) })
export function aboutText(value: NamedAbout | null, words: LedgerWords): string {
  if (!value) return words.t("noValue")
  if (value.document) return paperText(value.document, false, words)
  return value.kind === "vatRates" ? words.t(`rates.${value.text}`) : value.text
}
export const subjectText = (subject: RowSubject, words: LedgerWords) => (subject.type === "account" ? [subject.code, subject.name].filter(Boolean).join(", ") : aboutText(subject.about, words))
/** «Содержание»: of a document — what the entry is about; of «Операция» — what was written. */
export const contentText = (kind: EntryKind, content: string, document: AboutDocument["kind"], { t }: LedgerWords) => (kind === "manual" ? content : t(`contents.${contentWord(kind, document)}`))

const filterOf = (subject: Extract<RowSubject, { type: "about" }>): ReportFilter => (subject.about
  ? { field: subject.kind, op: "equal", values: [{ ...(subject.about.id ? { id: subject.about.id } : {}), text: subject.about.text }] } : { field: subject.kind, op: "empty", values: [] })
/** What stands behind a row: its own account or the one above it, and the values on the way to it. */
export function drillOf(above: Drill, subject: RowSubject): Drill {
  return subject.type === "account" ? { account: subject.code, filters: above.filters } : { account: above.account, filters: [...above.filters, filterOf(subject)] }
}

const COLUMNS = ["openingDebit", "openingCredit", "debit", "credit", "closingDebit", "closingCredit"] as const
const cell = (figure: string, scale: number): SheetCell => (figure ? { figure, scale } : "")
const cells = (columns: Columns, scale: number): SheetCell[] => COLUMNS.map((one) => cell(columns[one], scale))

export function ledgerSheet(data: LedgerReportData, words: LedgerWords, locale: string): LedgerSheet {
  const { t, about } = words
  const { settings } = data
  const name = settings.about ? about(settings.about) : ""
  const title = t(`titles.${data.report}`, { period: periodText(data.period, locale), account: data.account?.code ?? "", about: name })
  const lines = [
    data.organization && t("chosen.organization", { name: data.organization }),
    ...settings.filters.map((one) => t("chosen.filter", { field: about(one.field), op: t(`ops.${one.op}`), value: one.values.map((value) => value.text).filter(Boolean).join(", ") })),
  ].filter(Boolean)
  const head = { title, lines }
  const right = (key: string, over?: string): SheetColumn => ({ key, label: t(`columns.${/Credit$|^credit$/.test(key) ? "credit" : "debit"}`), right: true, ...(over ? { over: t(`columns.${over}`) } : {}) })
  const figureColumns = [right("openingDebit", "openingOver"), right("openingCredit", "openingOver"), right("debit", "turnoverOver"), right("credit", "turnoverOver"), right("closingDebit", "closingOver"), right("closingCredit", "closingOver")]

  if (data.card) return { ...head, ...cardRows(data, words) }
  if (data.analysis) return { ...head, columns: [{ key: "subject", label: t("columns.account") }, { key: "corr", label: t("columns.corr") }, right("debit"), right("credit")], rows: data.analysis.flatMap((row) => analysisRows(row, 0, { account: row.subject.type === "account" ? row.subject.code : "", filters: settings.filters }, words)) }

  const table = data.table ?? { rows: [], total: null }
  const twoFloors = table.total?.pieces != null
  const [money, pieces] = [settings.measures.includes("amount") || !twoFloors, twoFloors]
  const floor = (key: string): SheetCell[] => (twoFloors ? [t(`measures.${key}`)] : [])
  const lineRows = (row: ReportRow, level: number, above: Drill): LedgerSheetRow[] => {
    const drill = drillOf(above, row.subject)
    const label = subjectText(row.subject, words)
    return [
      ...(money ? [{ key: row.key, level, drill, cells: [label, ...floor("amount"), ...cells(columnsOf(row.kind, row.money), SCALE.money)] }] : []),
      ...(pieces && row.pieces ? [{ key: `${row.key}|pieces`, level, drill, cells: [money ? "" : label, ...floor("quantity"), ...cells(columnsOf(row.kind, row.pieces, SCALE.quantity), SCALE.quantity)] }] : []),
      ...row.children.flatMap((child) => lineRows(child, level + 1, drill)),
    ]
  }
  const subject = data.report === "subkonto" ? name : data.report === "account" ? t("columns.accountAbout") : t("columns.account")
  const { total } = table
  return {
    ...head, columns: [{ key: "subject", label: subject }, ...(twoFloors ? [{ key: "measure", label: t("columns.measures") }] : []), ...figureColumns],
    rows: [
      ...table.rows.flatMap((row) => lineRows(row, 0, { account: data.account?.code ?? "", filters: settings.filters })),
      ...(total && table.rows.length && money ? [{ key: "total", level: 0, total: true, cells: [t("columns.sum"), ...floor("amount"), ...cells(total.money, SCALE.money)] }] : []),
      ...(total?.pieces && table.rows.length ? [{ key: "total|pieces", level: 0, total: true, cells: [money ? "" : t("columns.sum"), ...floor("quantity"), ...cells(total.pieces, SCALE.quantity)] }] : []),
    ],
  }
}

/** «Начальное сальдо», the accounts on the other side, «Оборот», «Конечное сальдо» — of the account and of each value under it. */
function analysisRows(row: AnalysisRow, level: number, above: Drill, words: LedgerWords): LedgerSheetRow[] {
  const { t } = words
  const drill = level ? drillOf(above, row.subject) : above
  const balance = (key: "opening" | "closing", figures: Figures): LedgerSheetRow[] => {
    const side = sided(row.kind, figures[key])
    return side.debit || side.credit || key === "opening" && !level ? [{ key: `${row.key}|${key}`, level, drill, cells: ["", t(`columns.${key}Balance`), cell(side.debit, SCALE.money), cell(side.credit, SCALE.money)] }] : []
  }
  const [name, ...rest] = [
    ...balance("opening", row.money),
    ...row.corr.map((one): LedgerSheetRow => ({ key: `${row.key}|${one.code}`, level, drill, cells: ["", one.code ? [one.code, one.name].filter(Boolean).join(", ") : t("noAccount"), cell(one.debit, SCALE.money), cell(one.credit, SCALE.money)] })),
    { key: `${row.key}|turnover`, level, drill, cells: ["", t("columns.turnover"), cell(columnsOf(null, row.money).debit, SCALE.money), cell(columnsOf(null, row.money).credit, SCALE.money)] } as LedgerSheetRow,
    ...balance("closing", row.money),
  ]
  const children = row.children.flatMap((child) => analysisRows(child, level + 1, drill, words))
  return [{ ...name, cells: [subjectText(row.subject, words), ...name.cells.slice(1)] }, ...rest, ...children]
}

/** The documents in the order of their days, after each entry the balance it left. */
function cardRows(data: LedgerReportData, words: LedgerWords): Pick<LedgerSheet, "columns" | "rows"> {
  const { t } = words
  const card = data.card!
  const twoFloors = card.pieces !== null
  const left = (balance: string, scale: number): SheetCell[] => { const side = sided(card.kind, balance, scale); const debit = Boolean(side.debit); return [side.debit || side.credit ? t(debit ? "sides.debit" : "sides.credit") : "", cell(side.debit || side.credit || "0", scale)] }
  const blank = (count: number): SheetCell[] => Array.from({ length: count }, () => "")
  const floor = (key: string): SheetCell[] => (twoFloors ? [t(`measures.${key}`)] : [])
  const values = (about: readonly NamedAbout[]) => about.map((one) => aboutText(one, words)).join("\n")
  const edge = (key: "opening" | "closing", balance: Figures, pieces: Figures | null): LedgerSheetRow[] => [
    { key, level: 0, total: true, cells: [t(`columns.${key}Card`), ...blank(3), ...floor("amount"), ...(key === "closing" ? ["", cell(balance.debit, SCALE.money), "", cell(balance.credit, SCALE.money)] : blank(4)), ...left(balance[key], SCALE.money)] },
    ...(pieces ? [{ key: `${key}|pieces`, level: 0, total: true, cells: [...blank(4), ...floor("quantity"), ...(key === "closing" ? ["", cell(pieces.debit, SCALE.quantity), "", cell(pieces.credit, SCALE.quantity)] : blank(4)), ...left(pieces[key], SCALE.quantity)] }] : []),
  ]
  const over = (key: string) => t(`columns.${key}`)
  return {
    columns: [
      { key: "date", label: t("columns.date") }, { key: "document", label: t("columns.document") }, { key: "debitAbout", label: t("columns.debitAbout") }, { key: "creditAbout", label: t("columns.creditAbout") },
      ...(twoFloors ? [{ key: "measure", label: t("columns.measures") }] : []),
      { key: "debitAccount", label: t("columns.account"), over: over("debit") }, { key: "debit", label: t("columns.total"), right: true, over: over("debit") },
      { key: "creditAccount", label: t("columns.account"), over: over("credit") }, { key: "credit", label: t("columns.total"), right: true, over: over("credit") },
      { key: "side", label: "", over: over("currentBalance") }, { key: "balance", label: t("columns.total"), right: true, over: over("currentBalance") },
    ],
    rows: [
      ...edge("opening", card.money, card.pieces),
      ...card.rows.flatMap((row, index): LedgerSheetRow[] => {
        const on = (side: "debit" | "credit") => row.on === side || row.on === "both"
        const paper = [paperText(row.document, row.reversal, words), contentText(row.kind, row.content, row.document.kind, words)].filter(Boolean).join("\n")
        return [
          { key: `${index}`, level: 1, cells: [
            documentDateText(row.date), { document: { kind: row.document.kind, id: row.documentId }, text: paper }, values(row.debit.about), values(row.credit.about), ...floor("amount"),
            row.debit.code, on("debit") ? cell(row.amount, SCALE.money) : "", row.credit.code, on("credit") ? cell(row.amount, SCALE.money) : "", ...left(row.balance, SCALE.money),
          ] },
          ...(twoFloors && row.pieces ? [{ key: `${index}|pieces`, level: 1, cells: [...blank(4), ...floor("quantity"), "", on("debit") ? cell(row.pieces, SCALE.quantity) : "", "", on("credit") ? cell(row.pieces, SCALE.quantity) : "", ...left(row.balancePieces ?? "0", SCALE.quantity)] }] : []),
        ]
      }),
      ...edge("closing", card.money, card.pieces),
    ],
  }
}

/** «Журнал проводок» (rule D-7.11): «N», the document with its organization, both sides with their analytics, the sum and the content. */
export function journalSheet(entries: readonly BookEntry[], organizations: ReadonlyMap<string, string>, words: LedgerWords): LedgerSheet {
  const { t } = words
  const side = ({ code, name, about, quantity, unit }: BookEntry["debit"]) => [[code, name].filter(Boolean).join(", "), ...about.map((one) => aboutText(one, words)), ...(quantity ? [t("pieces", { quantity: quantity.replace(/\.?0+$/, "").replace(".", ","), unit })] : [])].filter(Boolean).join("\n")
  return {
    title: t("titles.journal"), lines: [],
    columns: [{ key: "n", label: t("columns.n") }, { key: "document", label: t("columns.document") }, { key: "debit", label: t("columns.debit") }, { key: "credit", label: t("columns.credit") }, { key: "total", label: t("columns.total"), right: true }, { key: "content", label: t("columns.content") }],
    rows: entries.map((entry) => ({
      key: `${entry.documentId}|${entry.date}|${entry.n}`, level: 1,
      cells: [String(entry.n), { document: { kind: entry.document.kind, id: entry.documentId }, text: [paperText(entry.document, entry.reversal, words), organizations.get(entry.legalEntityId)].filter(Boolean).join("\n") }, side(entry.debit), side(entry.credit), cell(entry.amount, SCALE.money), contentText(entry.kind, entry.content, entry.document.kind, words)],
    })),
  }
}
