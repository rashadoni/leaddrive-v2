import { prisma } from "@/lib/prisma"
import { dayDate, dayOf, ORDER_INCLUDE, orderView, peopleOf, type OrderRow } from "@/lib/manufacturing/orders"
import { namesOf } from "@/lib/manufacturing/people"
import type { SheetSpec } from "@/lib/export/tabular"

/**
 * How the workshop did: orders due in the period — on time or not, planned
 * against actual time by stage, and, for those who see costs, the planned profit.
 * Currencies are never added together.
 */
export const REPORT_MAX_ORDERS = 2000

export function reportPeriod(params: URLSearchParams, today: string): { from: string; to: string } | null {
  const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
  const to = params.get("to") || today
  if (!valid(to)) return null
  const from = params.get("from") || dayOf(new Date(Date.parse(to) - 89 * 86_400_000))
  return valid(from) && from <= to ? { from, to } : null
}

export async function productionReport(orgId: string, period: { from: string; to: string }, input: { today: string; costs: boolean; dayIn: (at: Date) => string }) {
  const rows = (await prisma.productionOrder.findMany({
    where: { organizationId: orgId, status: { not: "cancelled" }, dueDate: { gte: dayDate(period.from), lte: dayDate(period.to) } },
    include: ORDER_INCLUDE,
    orderBy: [{ dueDate: "desc" }, { seq: "desc" }],
    take: REPORT_MAX_ORDERS,
  })) as OrderRow[]
  const names = await namesOf(orgId, peopleOf(rows))
  const views = rows.map((row) => orderView(row, names, input))

  const orders = views.map((order) => {
    const readyDay = order.readyAt ? input.dayIn(order.readyAt) : null
    // Late: finished after the day it was promised for, or still being made after it.
    const late = readyDay ? Math.max(0, Math.round((Date.parse(readyDay) - Date.parse(order.dueDate)) / 86_400_000)) : order.daysLate
    return {
      id: order.id, number: order.number, name: order.name, quantity: order.quantity, unit: order.unit, customerName: order.customerName,
      status: order.status, dueDate: order.dueDate, readyDay, late, plannedMinutes: order.plannedMinutes, actualMinutes: order.actualMinutes,
      currency: order.cost?.currency ?? null, revenue: order.cost?.revenue ?? null, cost: order.cost?.plan.total ?? null, profit: order.cost?.profit?.amount ?? null,
    }
  })

  // An order is judged once its day has come or it is ready; one due next week is neither on time nor late.
  const judged = orders.filter((order) => order.readyDay !== null || order.late > 0)
  const stages = new Map<string, { name: string; count: number; planned: number; actual: number }>()
  for (const order of views) {
    for (const stage of order.stages) {
      if (stage.actualMinutes === null) continue
      const key = stage.name.toLocaleLowerCase("az")
      const row = stages.get(key) ?? { name: stage.name, count: 0, planned: 0, actual: 0 }
      row.count += 1
      row.planned += stage.plannedMinutes
      row.actual += stage.actualMinutes
      stages.set(key, row)
    }
  }
  const money = new Map<string, { currency: string; revenue: number; cost: number; profit: number; orders: number }>()
  for (const order of orders) {
    if (order.currency === null || order.profit === null || order.revenue === null || order.cost === null) continue
    const row = money.get(order.currency) ?? { currency: order.currency, revenue: 0, cost: 0, profit: 0, orders: 0 }
    row.revenue += order.revenue
    row.cost += order.cost
    row.profit += order.profit
    row.orders += 1
    money.set(order.currency, row)
  }
  return {
    period,
    capped: rows.length === REPORT_MAX_ORDERS,
    totals: {
      orders: orders.length,
      judged: judged.length,
      onTime: judged.filter((order) => order.late === 0).length,
      lateNow: orders.filter((order) => order.readyDay === null && order.late > 0).length,
    },
    money: input.costs ? [...money.values()] : null,
    stages: [...stages.values()].sort((a, b) => b.actual - a.actual),
    orders,
  }
}

export type ProductionReport = Awaited<ReturnType<typeof productionReport>>

type Lang = "az" | "ru" | "en"
const W: Record<Lang, Record<string, string>> = {
  az: { orders: "Sifarişlər", stages: "Mərhələlər", number: "№", name: "Məhsul", quantity: "Miqdar", unit: "Vahid", customer: "Müştəri", status: "Status", due: "Müddət", ready: "Hazır oldu", late: "Gecikmə, gün", planned: "Plan, dəq", actual: "Fakt, dəq", currency: "Valyuta", revenue: "Satış qiyməti", cost: "Maya dəyəri (plan)", profit: "Mənfəət (plan)", stage: "Mərhələ", count: "Bitib", planned_s: "Planlaşdırılıb", in_work: "İşdə", ready_s: "Hazırdır", delivered: "Təhvil verilib" },
  ru: { orders: "Заказы", stages: "Этапы", number: "№", name: "Изделие", quantity: "Количество", unit: "Ед.", customer: "Клиент", status: "Статус", due: "Срок", ready: "Готов", late: "Опоздание, дн.", planned: "План, мин", actual: "Факт, мин", currency: "Валюта", revenue: "Цена продажи", cost: "Себестоимость (план)", profit: "Прибыль (план)", stage: "Этап", count: "Закончено", planned_s: "Запланирован", in_work: "В работе", ready_s: "Готов", delivered: "Выдан" },
  en: { orders: "Orders", stages: "Stages", number: "No.", name: "Product", quantity: "Quantity", unit: "Unit", customer: "Customer", status: "Status", due: "Due", ready: "Ready", late: "Late, days", planned: "Plan, min", actual: "Actual, min", currency: "Currency", revenue: "Sale price", cost: "Cost (plan)", profit: "Profit (plan)", stage: "Stage", count: "Finished", planned_s: "Planned", in_work: "In work", ready_s: "Ready", delivered: "Handed over" },
}

export function productionSheets(report: ProductionReport, lang: Lang): SheetSpec[] {
  const w = W[lang]
  const status: Record<string, string> = { planned: w.planned_s, in_work: w.in_work, ready: w.ready_s, delivered: w.delivered }
  const costs = report.money !== null
  return [
    {
      name: w.orders,
      headers: [w.number, w.name, w.quantity, w.unit, w.customer, w.status, w.due, w.ready, w.late, w.planned, w.actual, ...(costs ? [w.currency, w.revenue, w.cost, w.profit] : [])],
      rows: report.orders.map((order) => [
        order.number, order.name, order.quantity, order.unit ?? "", order.customerName ?? "", status[order.status] ?? order.status, order.dueDate, order.readyDay ?? "", order.late || "", order.plannedMinutes, order.actualMinutes || "",
        ...(costs ? [order.currency ?? "", order.revenue ?? "", order.cost ?? "", order.profit ?? ""] : []),
      ]),
    },
    { name: w.stages, headers: [w.stage, w.count, w.planned, w.actual], rows: report.stages.map((stage) => [stage.name, stage.count, stage.planned, stage.actual]) },
  ]
}
