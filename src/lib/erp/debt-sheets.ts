/**
 * The reports on debts and money as sheets (ERP card 037; rules T-01–T-07): the columns as the program names them, a debt and an advance
 * side by side. The same sheet stands on the screen, in «Печать» and in the file. `open` — what a sum of the row leads to: the same
 * report told of it, or the money of one place.
 */
import type { MoneyFlowReport, MoneyStandingReport } from "@/lib/erp/cash-reports-store"
import { CASH_PLACE, type MoneyPlace } from "@/lib/erp/cash-reports"
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { DEBT_COLUMNS, debtSpans, type AgeFigures, type DebtColumn, type DebtFigures } from "@/lib/erp/debt-reports"
import type { DebtAgesReport, DebtNames, DebtTurnoverReport, UnpaidReport } from "@/lib/erp/debt-reports-store"
import { SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import type { DebtDepth } from "@/lib/erp/money-report-request"
import { dayText, periodText, type Sheet, type SheetCell, type SheetColumn, type SheetRow, type Words } from "@/lib/erp/report-sheet"

export type SheetOpen = { counterparty: string } | { place: string } | { way: "in" | "out"; article: string }
export interface DebtSheetRow extends SheetRow { open?: SheetOpen }
export interface DebtSheet extends Sheet { rows: DebtSheetRow[] }

const sum = (figure: string): SheetCell => ({ figure, scale: SCALE.money })
/** Nothing stood or moved: the cell is empty, as in the program. */
const said = (figure: string): SheetCell => (/[1-9]/.test(figure) ? sum(figure) : "")

const partyName = (names: DebtNames, id: string, t: Words) => names.companies[id]?.name || t("noValue")
const contractName = (names: DebtNames, id: string, t: Words) => { const name = names.contracts[id] ?? ""; return name === WITHOUT_CONTRACT ? t("debts.withoutContract") : name || t("noValue") }
function paperCell(names: DebtNames, id: string, t: Words): SheetCell {
  const paper = names.papers[id]
  return paper ? { document: { kind: paper.kind, id: paper.id }, text: t("document", { kind: t(`kinds.${paper.kind}`), number: paper.number, date: documentDateText(paper.date) }) } : t("noValue")
}
const chosen = (report: { organization: string; counterpartyId: string } & DebtNames, t: Words) => [
  report.organization && t("chosen.organization", { name: report.organization }), report.counterpartyId && t("debts.chosen", { name: partyName(report, report.counterpartyId, t) }),
].filter((line): line is string => Boolean(line))

/** «Задолженность покупателей», «Задолженность поставщикам» (rules T-01, T-02). */
export function debtTurnoverSheet(report: DebtTurnoverReport, depth: DebtDepth, t: Words, locale: string): DebtSheet {
  const { side, period } = report
  const over: Record<DebtColumn, string> = {
    openingDebt: t("debts.standing", { day: dayText(period.from) }), openingAdvance: t("debts.standing", { day: dayText(period.from) }), charged: t(`debts.${side}.trade`), paid: t(`debts.${side}.trade`),
    received: t("debts.prepaid"), offset: t("debts.prepaid"), closingDebt: t("debts.standing", { day: dayText(period.to) }), closingAdvance: t("debts.standing", { day: dayText(period.to) }),
  }
  const label = (key: DebtColumn) => (key.endsWith("Debt") ? t("debts.debt") : key.endsWith("Advance") ? t("debts.advance") : t(`debts.${side}.${key}`))
  const cells = (row: DebtFigures) => DEBT_COLUMNS.map((key) => said(row[key]))
  const flat = depth === "party"
  return {
    title: t(`debts.titles.${side}`, { period: periodText(period, locale) }), lines: chosen(report, t),
    columns: [{ key: "party", label: t(`debts.${side}.party`) }, ...DEBT_COLUMNS.map((key): SheetColumn => ({ key, label: label(key), right: true, over: over[key] }))],
    rows: [
      ...report.parties.flatMap((party): DebtSheetRow[] => [
        { key: party.id, level: flat ? 1 : 0, open: { counterparty: party.id }, cells: [partyName(report, party.id, t), ...cells(party)] },
        ...(flat ? [] : party.contracts.flatMap((contract): DebtSheetRow[] => [
          { key: `${party.id}|${contract.id}`, level: 1, open: { counterparty: party.id }, cells: [contractName(report, contract.id, t), ...cells(contract)] },
          ...(depth === "document" ? contract.documents.map((document): DebtSheetRow => ({ key: `${party.id}|${contract.id}|${document.id}`, level: 2, cells: [paperCell(report, document.id, t), ...cells(document)] })) : []),
        ])),
      ]),
      ...(report.parties.length ? [{ key: "total", level: 0, total: true, cells: [t("columns.sum"), ...cells(report.total)] }] : []),
    ],
  }
}

/** «До 7 дней», «От 8 до 15 дней» … «Свыше 90 дней». */
export const spanText = ({ from, to }: { from: number; to: number | null }, t: Words) => (to === null ? t("debts.span.over", { days: from - 1 }) : from === 0 ? t("debts.span.upTo", { days: to }) : t("debts.span.between", { from, to }))
/** «Задолженность покупателей / поставщикам по срокам долга» (rule T-03): the days of shipping and of payment are said of buyers alone, as in the program. */
export function debtAgesSheet(report: DebtAgesReport, depth: DebtDepth, t: Words): DebtSheet {
  const { side, ages } = report
  const customer = side === "customer"
  const right = (key: string, label: string, over?: string): SheetColumn => ({ key, label, right: true, ...(over ? { over } : {}) })
  const cells = (row: AgeFigures, dates: { day: string; due: string; lateDays: number } | null): SheetCell[] => [
    ...(customer ? [dates ? dayText(dates.day) : "", dates ? dayText(dates.due) : ""] : []), said(row.total), said(row.late), ...(customer ? [dates?.lateDays ? String(dates.lateDays) : ""] : []), ...row.ages.map(said),
  ]
  const flat = depth === "party"
  return {
    title: t(`debts.titles.${side}Ages`, { day: dayText(report.on) }), lines: [...chosen(report, t), t("debts.lateNote")],
    columns: [
      { key: "party", label: t(`debts.${side}.party`) }, ...(customer ? [{ key: "day", label: t("debts.shipped") }, { key: "due", label: t("debts.expected") }] : []), right("total", t("debts.total")), right("late", t("debts.late")),
      ...(customer ? [right("lateDays", t("debts.lateDays"))] : []), ...debtSpans(ages.days).map((span, index) => right(`age${index}`, spanText(span, t), t("debts.byAge"))),
    ],
    rows: [
      ...ages.parties.flatMap((party): DebtSheetRow[] => [
        { key: party.id, level: flat ? 1 : 0, open: { counterparty: party.id }, cells: [partyName(report, party.id, t), ...cells(party, party)] },
        ...(flat ? [] : party.documents.map((document): DebtSheetRow => ({ key: `${party.id}|${document.id}`, level: 2, cells: [paperCell(report, document.id, t), ...cells(document, document)] }))),
      ]),
      ...(ages.parties.length ? [{ key: "total", level: 0, total: true, cells: [t("columns.sum"), ...cells(ages.total, null)] }] : []),
    ],
  }
}

/** «Счета, не оплаченные покупателями» (rule T-04). */
export function unpaidSheet(report: UnpaidReport, t: Words): DebtSheet {
  const many = report.totals.length > 1
  return {
    title: t("debts.titles.unpaid", { day: dayText(report.today) }), lines: report.counterpartyId ? [t("debts.chosen", { name: report.counterpartyName })] : [],
    columns: [
      { key: "date", label: t("debts.unpaid.date") }, { key: "number", label: t("debts.unpaid.number") }, { key: "party", label: t("columns.counterparty") }, { key: "due", label: t("debts.unpaid.due") }, { key: "phone", label: t("debts.unpaid.phone") }, { key: "email", label: t("debts.unpaid.email") },
      { key: "total", label: t("debts.unpaid.total"), right: true }, { key: "paid", label: t("debts.unpaid.paid"), right: true }, { key: "left", label: t("debts.unpaid.left"), right: true }, ...(many ? [{ key: "currency", label: t("debts.unpaid.currency") }] : []),
    ],
    rows: [
      ...report.invoices.map((one): DebtSheetRow => ({ key: one.id, level: 1, late: (one.lateDays ?? 0) > 0, ...(one.counterpartyId ? { open: { counterparty: one.counterpartyId } } : {}), cells: [dayText(one.date), one.number, one.counterpartyName, one.due ? dayText(one.due) : "", one.phone, one.email, sum(one.total), said(one.paid), sum(one.left), ...(many ? [one.currency] : [])] })),
      ...report.totals.map((one): DebtSheetRow => ({ key: `total|${one.currency}`, level: 0, total: true, cells: [t("columns.sum"), "", "", "", "", "", sum(one.total), said(one.paid), sum(one.left), ...(many ? [one.currency] : [])] })),
    ],
  }
}

/** «Остатки денежных средств» (rule T-05). */
export function moneyStandingSheet(report: MoneyStandingReport, t: Words): DebtSheet {
  const place = (one: MoneyPlace): DebtSheetRow => ({ key: `${one.legalEntityId}|${one.accountId}`, level: 1, open: { place: one.accountId || CASH_PLACE }, cells: [[one.number, one.name].filter(Boolean).join(", ") || t("noValue"), sum(one.amount)] })
  const group = (key: "cash" | "bank", total: string): DebtSheetRow => ({ key, level: 0, cells: [t(`debts.money.${key}`), sum(total)] })
  return {
    title: t("debts.titles.standing", { day: dayText(report.on) }), lines: report.organization ? [t("chosen.organization", { name: report.organization })] : [],
    columns: [{ key: "place", label: t("debts.money.place") }, { key: "amount", label: "AZN", right: true }],
    rows: [group("cash", report.cashTotal), ...report.cash.map(place), group("bank", report.bankTotal), ...report.bank.map(place), { key: "total", level: 0, total: true, cells: [t("columns.sum"), sum(report.total)] }],
  }
}

/** «Анализ движений денежных средств» (rule T-06): what stood, what came and went by articles, the net flow, what is left. */
export function moneyFlowSheet(report: MoneyFlowReport, t: Words, locale: string): DebtSheet {
  const { flow } = report
  const items = (way: "in" | "out"): DebtSheetRow[] => flow.items.filter((one) => one.way === way).flatMap((one): DebtSheetRow[] => [
    { key: `${way}|${one.id}|${one.inside}`, level: 1, open: { way, article: one.id }, cells: [report.articles[one.id]?.name || t("debts.money.noArticle"), sum(one.amount)] },
    ...one.documents.map((document): DebtSheetRow => {
      const paper = report.papers[document.id]
      return { key: `${way}|${one.id}|${document.id}`, level: 2, cells: [paper ? { document: { kind: paper.kind, id: paper.id }, text: [t("document", { kind: t(`kinds.${paper.kind}`), number: paper.number, date: documentDateText(paper.date) }), paper.party].filter(Boolean).join(" · ") } : t("noValue"), sum(document.amount)] }
    }),
  ])
  const line = (key: string, amount: string, total = false): DebtSheetRow => ({ key, level: 0, total, cells: [t(`debts.money.${key}`), sum(amount)] })
  const place = report.place === CASH_PLACE ? t("debts.money.cash") : report.placeName
  return {
    title: t("debts.titles.flow", { period: periodText(report.period, locale) }), lines: [report.organization && t("chosen.organization", { name: report.organization }), place && t("debts.money.chosen", { name: place })].filter((one): one is string => Boolean(one)),
    columns: [{ key: "article", label: t("debts.money.article") }, { key: "amount", label: t("columns.total"), right: true }],
    rows: [line("opening", flow.opening, true), line("came", flow.came), ...items("in"), line("went", flow.went), ...items("out"), line("net", flow.net, true), line("closing", flow.closing, true)],
  }
}
