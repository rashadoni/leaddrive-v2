/**
 * What the address of a report on debts or money asks for (ERP card 037): the screen writes it, the routes read it, and a sum that is
 * pressed leads to the same report told of one row (rule T-07). Pure: no imports of the server.
 */
import { isMoneyWay, type MoneyWay } from "@/lib/erp/cash-reports"
import { DEBT_DAYS, isDebtSide, readDebtDays, type DebtSide } from "@/lib/erp/debt-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { isDay } from "@/lib/erp/stock-reports"

/** turnover — «Задолженность покупателей / поставщикам» for a period; ages — the same by how long the debt stands. */
export const DEBT_REPORTS = ["ages", "turnover"] as const
export type DebtReport = (typeof DEBT_REPORTS)[number]
/** How deep the sheet goes: the counterparty, its contracts, their documents. */
export const DEBT_DEPTHS = ["party", "contract", "document"] as const
export type DebtDepth = (typeof DEBT_DEPTHS)[number]
export interface DebtAsked { report: DebtReport; side: DebtSide; from: string; to: string; on: string; organization: string; counterparty: string; days: number[]; depth: DebtDepth }

/** standing — «Остатки денежных средств» on a day; flow — «Анализ движений денежных средств» for a period. */
export const MONEY_REPORTS = ["flow", "standing"] as const
export type MoneyReport = (typeof MONEY_REPORTS)[number]
export interface MoneyAsked { report: MoneyReport; from: string; to: string; on: string; organization: string; place: string; article: { way: MoneyWay; id: string } | null }

const one = <T extends string>(list: readonly T[], text: string | null, usual: T): T => list.find((each) => each === text) ?? usual
/** An address without a period asks for the month a day is in. */
export function periodAsked({ from, to }: { from: string; to: string }, today: string): { from: string; to: string } {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  return from ? { from, to } : { from: `${today.slice(0, 7)}-01`, to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) }
}
const short = (text: string | null) => (text ?? "").slice(0, 64)
/** A period or a day the report cannot do without; null — it is not one. */
const days = (params: URLSearchParams, period: boolean): { from: string; to: string; on: string } | null => {
  const [from, to, on] = [params.get("from") ?? "", params.get("to") ?? "", params.get("on") ?? ""]
  if (period) return !from && !to ? { from, to, on: "" } : isDay(from) && isDay(to) && from <= to ? { from, to, on: "" } : null
  return on === "" || isDay(on) ? { from: "", to: "", on } : null
}

export function debtAsked(params: URLSearchParams): DebtAsked | null {
  const [side, report, intervals] = [params.get("side") ?? "customer", one(DEBT_REPORTS, params.get("report"), "ages"), readDebtDays(params.get("days"))]
  const when = days(params, report === "turnover")
  if (!isDebtSide(side) || !when || !intervals) return null
  return { report, side, ...when, organization: short(params.get(ORGANIZATION_PARAM)), counterparty: short(params.get("counterparty")), days: intervals, depth: one(DEBT_DEPTHS, params.get("depth"), "party") }
}
export function debtQuery(asked: DebtAsked): string {
  return new URLSearchParams({
    report: asked.report, side: asked.side, ...(asked.report === "turnover" ? (asked.from ? { from: asked.from, to: asked.to } : {}) : asked.on ? { on: asked.on } : {}), ...(asked.organization ? { [ORGANIZATION_PARAM]: asked.organization } : {}),
    ...(asked.counterparty ? { counterparty: asked.counterparty } : {}), ...(asked.report === "ages" && asked.days.join() !== DEBT_DAYS.join() ? { days: asked.days.join() } : {}), ...(asked.depth !== "party" ? { depth: asked.depth } : {}),
  }).toString()
}

export function moneyAsked(params: URLSearchParams): MoneyAsked | null {
  const report = one(MONEY_REPORTS, params.get("report"), "flow")
  const when = days(params, report === "flow")
  if (!when) return null
  const way = params.get("way") ?? ""
  return { report, ...when, organization: short(params.get(ORGANIZATION_PARAM)), place: short(params.get("place")), article: isMoneyWay(way) ? { way, id: short(params.get("article")) } : null }
}
export function moneyQuery(asked: MoneyAsked): string {
  return new URLSearchParams({
    report: asked.report, ...(asked.report === "flow" ? (asked.from ? { from: asked.from, to: asked.to } : {}) : asked.on ? { on: asked.on } : {}), ...(asked.organization ? { [ORGANIZATION_PARAM]: asked.organization } : {}),
    ...(asked.report === "flow" && asked.place ? { place: asked.place } : {}), ...(asked.report === "flow" && asked.article ? { way: asked.article.way, article: asked.article.id } : {}),
  }).toString()
}
