/** Budgets in Excel: the board as a file, and a file of new budgets checked line by line before any of them is written. */
import type { SheetSpec } from "@/lib/export/tabular"
import type { Sheet } from "@/lib/imports/spreadsheet"
import { foldCategory, overlaps, periodOf } from "./rules"
import type { BudgetRow, Department, NewBudget } from "./store"

type Lang = "az" | "ru" | "en"
const HEAD: Record<Lang, string[]> = {
  az: ["Şöbə", "Növ", "Başlanğıc", "Son", "Büdcə", "Valyuta", "Təsdiq gözləyir", "Söz verilib", "Xərclənib", "Qalıb", "İstifadə, %"],
  ru: ["Отдел", "Вид", "Начало", "Конец", "Бюджет", "Валюта", "Ждёт согласования", "Обещано", "Потрачено", "Осталось", "Использовано, %"],
  en: ["Department", "Kind", "Start", "End", "Budget", "Currency", "Waiting for approval", "Promised", "Spent", "Left", "Used, %"],
}
export const budgetSheets = (rows: readonly BudgetRow[], lang: Lang): SheetSpec[] => [{
  name: lang === "ru" ? "Бюджеты" : lang === "en" ? "Budgets" : "Büdcələr", headers: HEAD[lang],
  rows: rows.map((one) => [one.department.name, one.category, one.start, one.end, one.amount, one.currency, one.asked, one.promised, one.spent, one.free, one.usedPct]),
}]

export type FileProblem = "department" | "period" | "amount" | "overlap"
export interface FileRow { row: number; department: string; category: string; start: string; end: string; amount: number; problem: FileProblem | null }
const place = (headers: readonly string[], index: number) => { const names = (["az", "ru", "en"] as const).map((lang) => foldCategory(HEAD[lang][index])); return headers.findIndex((one) => names.includes(foldCategory(one))) }
function dayText(value: string): string | null {
  const text = value.trim(), plain = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text)
  const day = plain ? `${plain[3]}-${plain[2].padStart(2, "0")}-${plain[1].padStart(2, "0")}` : text.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day ? day : null
}
/** «1 200,50» and «1200.50» are one sum. */
const sum = (value: string) => { const text = value.replace(/[\s\u00a0]/g, "").replace(/,(?=\d{1,2}$)/, ".").replace(/,/g, ""); return /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN }

/** The end may be left out: then it is the end of the year. `null` — the file has no such columns. */
export function readBudgetFile(sheet: Sheet, standing: readonly BudgetRow[]): FileRow[] | null {
  const [department, category, start, end, amount] = [0, 1, 2, 3, 4].map((index) => place(sheet.headers, index))
  if (department < 0 || start < 0 || amount < 0) return null
  const taken = standing.filter((one) => one.status === "open").map((one) => ({ department: one.department.name, category: one.category, start: one.start, end: one.end }))
  return sheet.rows.flatMap((cells, index): FileRow[] => {
    const cell = (at: number) => (at < 0 ? "" : (cells[at] ?? "").trim())
    if (!cells.some((one) => one.trim())) return []
    const from = dayText(cell(start)), to = cell(end) ? dayText(cell(end)) : from ? periodOf("year", from).end : null, money = sum(cell(amount))
    const one = { row: index + 2, department: cell(department).slice(0, 80), category: cell(category).slice(0, 80), start: from ?? "", end: to ?? "", amount: Number.isFinite(money) ? Math.round(money * 100) / 100 : 0 }
    const problem: FileProblem | null = !one.department ? "department" : !from || !to || to < from ? "period" : !(one.amount > 0) ? "amount"
      : taken.some((other) => foldCategory(other.department) === foldCategory(one.department) && foldCategory(other.category) === foldCategory(one.category) && overlaps(other, one)) ? "overlap" : null
    if (!problem) taken.push(one)
    return [{ ...one, problem }]
  })
}
export const fileBudgets = (rows: readonly FileRow[], departments: readonly Department[]): NewBudget[] => rows.filter((one) => !one.problem).map((one) => ({ departmentId: departments.find((dep) => foldCategory(dep.name) === foldCategory(one.department))!.id, category: one.category, start: one.start, end: one.end, amount: one.amount }))
