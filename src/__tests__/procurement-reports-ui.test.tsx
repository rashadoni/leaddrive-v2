// @vitest-environment jsdom
/** «Təchizat hesabatları» on the screen and the rules behind it (docs/mockups/procurement-reports). The real component and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ProcurementReports } from "@/components/procurement/reports/report"
import { PURCHASE_ORDER_STATUSES } from "@/lib/procurement/order-status"
import { reportSheets } from "@/lib/procurement/report-files"
import type { ProcurementReport } from "@/lib/procurement/reports"
import { lookAt, moneyOf, monthsOf, shelfOf, suppliersOf, type ReportOrder } from "@/lib/procurement/reports-view"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const show = async (locale: "az" | "ru" | "en" = "ru") => { render(<NextIntlClientProvider locale={locale} messages={{ az, ru, en }[locale] as never} timeZone="Asia/Baku" onError={(error) => { throw error }}><ProcurementReports /></NextIntlClientProvider>); await settle() }

let seq = 0
const order = (over: Partial<ReportOrder>): ReportOrder => ({ id: `o${++seq}`, number: `PO-${seq}`, supplierId: "tea", supplier: "Çay Evi MMC", deal: null, status: "received", currency: "AZN", total: 100, createdAt: "2026-09-10T08:00:00.000Z", expectedDeliveryAt: "2026-09-16T00:00:00.000Z", receivedAt: "2026-09-16T00:00:00.000Z", delayDays: 0, late: false, lateDays: 0, ...over })
const report = (orders: ReportOrder[], deals: ProcurementReport["deals"] = []): ProcurementReport => {
  const judged = orders.filter((one) => one.delayDays !== null && one.status === "received"), onTime = judged.filter((one) => !one.delayDays)
  return { period: { from: "2026-07-04T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" }, kpis: { orders: orders.length, committedByCurrency: {}, received: judged.length, judged: judged.length, onTime: onTime.length, onTimePct: judged.length ? Math.round((onTime.length / judged.length) * 1000) / 10 : null, averageDelayDays: 0.7, lateOpen: 0, averageApprovalHours: 4.7 }, orders, suppliers: [], deals }
}
const deal = (dealId: string, revenue: number, cost: number | null): ProcurementReport["deals"][number] => ({ dealId, deal: `Deal ${dealId}`, currency: "AZN", revenue, cost, margin: cost === null ? null : revenue - cost, marginPct: cost === null || !revenue ? null : ((revenue - cost) / revenue) * 100, otherCurrency: cost === null })
let data: () => ProcurementReport | undefined, asked: string[]
beforeEach(() => { seq = 0; asked = []; window.history.replaceState(null, "", "/procurement/reports?from=2026-07-04&to=2026-12-31"); vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); const body = data(); return new Response(JSON.stringify({ data: body }), { status: body ? 200 : 500 }) })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("the rules", () => {
  it("puts every order on one shelf, and only promised money is a cost", () => {
    expect(PURCHASE_ORDER_STATUSES.map((status) => shelfOf({ status, late: false }))).toEqual(["wait", "wait", "way", "gone", "way", "way", "way", "way", "got", "gone"])
    expect(shelfOf({ status: "sent", late: true })).toBe("late")
    expect(moneyOf([order({ total: 100 }), order({ total: 7, status: "draft" }), order({ total: 9, status: "cancelled" }), order({ total: 300, currency: "USD", status: "sent" })])).toEqual([{ currency: "USD", total: 300 }, { currency: "AZN", total: 100 }])
  })
  it("names a supplier only when lateness is a habit, and a thin deal only next to another one", () => {
    const once = [order({ delayDays: 3 }), order({}), order({})], rare = [...once, ...Array.from({ length: 6 }, () => order({})), order({ delayDays: 1 })]
    expect([lookAt(report(once), "AZN").supplier, lookAt(report(rare), "AZN").supplier]).toEqual([null, null])
    expect(lookAt(report([order({ delayDays: 3 }), order({ delayDays: 1 }), order({})]), "AZN").supplier).toMatchObject({ id: "tea", late: 2 })
    expect(lookAt(report(once, [deal("a", 100, 40)]), "AZN").deal).toBeNull()
    expect(lookAt(report(once, [deal("a", 100, 40), deal("b", 100, 90), deal("c", 100, null)]), "AZN").deal?.dealId).toBe("b")
    expect(lookAt(report(once, [deal("a", 100, 140)]), "AZN").deal?.dealId).toBe("a")
  })
  it("sorts suppliers by money of the main currency or by how often they are late", () => {
    const rows = [order({ supplierId: "a", supplier: "A", total: 500 }), order({ supplierId: "b", supplier: "B", total: 100, delayDays: 2 }), order({ supplierId: "c", supplier: "C", total: 900, status: "cancelled" })]
    expect(suppliersOf(rows, "sum", "AZN").map((one) => one.id)).toEqual(["a", "b"]); expect(suppliersOf(rows, "late", "AZN").map((one) => one.id)).toEqual(["b", "a"])
  })
  it("counts the months of a period across a year", () => { expect(monthsOf("2026-11-30", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]) })
  it("says the state of an order in words in the file too", () => { for (const lang of ["az", "ru", "en"] as const) expect(reportSheets(report(PURCHASE_ORDER_STATUSES.map((status) => order({ status }))), lang)[0].rows.map((row) => row[3])).toEqual(PURCHASE_ORDER_STATUSES.map((status) => ({ az, ru, en }[lang].procurement.common.orderStatus[status]))) })
})

describe("the page", () => {
  const rows = () => [order({ total: 900 }), order({ total: 1130, delayDays: 3, createdAt: "2026-11-14T08:00:00.000Z" }), order({ total: 380, status: "sent", delayDays: null, receivedAt: null, late: true, lateDays: 2, createdAt: "2026-12-22T08:00:00.000Z" }), order({ supplierId: "packs", supplier: "Nümunə Qablaşdırma MMC", total: 640, status: "pending_approval", delayDays: null, receivedAt: null, createdAt: "2026-12-30T08:00:00.000Z" })]
  it("says it in one sentence, with the files of the same period", async () => {
    data = () => report(rows(), [deal("a", 3200, 2150), deal("b", 1290, 1130)]); await show()
    expect(asked).toEqual(["/api/v1/procurement/reports?from=2026-07-04&to=2026-12-31"])
    expect(get("report-says").textContent).toMatch(/^На закупки ушло 2\s410,00/); expect(get("report-delivered").textContent).toBe("Пришло 2 поставки, вовремя 1."); expect(get("figure-onTime").textContent).toContain("50%")
    expect(get("report-pdf").getAttribute("href")).toBe("/api/v1/procurement/reports/export?from=2026-07-04&to=2026-12-31&format=pdf&lang=ru")
    expect(get("look-late").getAttribute("href")).toBe("/procurement/orders/o3"); expect(get("look-late").textContent).toContain("PO-3 опаздывает на 2 дн."); expect(get("look-deal").textContent).toContain("12%")
  })
  it("opens a supplier from the tile, and a month keeps only its orders", async () => {
    data = () => report(rows()); await show()
    expect(get("supplier-orders-tea")).toBeNull(); await press("look-supplier"); expect(get("supplier-orders-tea").querySelectorAll("a[data-testid^='order-']")).toHaveLength(3)
    const list = () => [...get("report-orders").querySelectorAll("a")].map((one) => one.dataset.testid)
    expect(list()).toEqual(["order-o3", "order-o4", "order-o2", "order-o1"]); expect(get("report-months").querySelectorAll("button")).toHaveLength(6)
    await press("month-2026-12"); expect(list()).toEqual(["order-o3", "order-o4"]); expect(get("month-sum").textContent).toMatch(/380,00/); await press("shelf-wait"); expect(list()).toEqual(["order-o4"]); await press("orders-every"); expect(list()).toHaveLength(4)
  })
  it("keeps the period in the address, and does not ask for a wrong one", async () => {
    data = () => report(rows()); await show(); expect(get("report-own")).toBeTruthy()
    fireEvent.change(get("report-from"), { target: { value: "2027-02-01" } }); await settle(); expect(asked).toHaveLength(1); expect(get("report-own").querySelector("[role=alert]")).toBeTruthy()
    await press("report-days-180"); expect(asked).toHaveLength(2); expect(window.location.search).toBe("?days=180"); expect(get("report-own")).toBeNull()
  })
  it("holds hundreds without a long page", async () => {
    data = () => report(Array.from({ length: 300 }, (_, index) => order({ supplierId: `s${index % 40}`, supplier: `Şirkət ${index % 40}` }))); await show()
    expect(document.querySelectorAll("[data-supplier]")).toHaveLength(6); expect(get("report-orders").querySelectorAll("a")).toHaveLength(6); await press("suppliers-all"); expect(document.querySelectorAll("[data-supplier]")).toHaveLength(40)
  })
  it("has words for every state in the three languages, for a loss, another currency and nothing at all", async () => {
    for (const locale of ["az", "ru", "en"] as const) {
      data = () => report([...PURCHASE_ORDER_STATUSES.map((status) => order({ status, delayDays: null })), order({ currency: "USD" })], [deal("a", 100, 140), deal("b", 0, 40), deal("c", 100, null)]); await show(locale)
      await press("supplier-tea"); await press("orders-all"); expect(get("procurement-reports").textContent).not.toMatch(/procurement\.|\{|#|NaN|undefined/); expect(get("months-USD")).toBeTruthy(); cleanup()
      data = () => report([]); await show(locale); expect(get("report-empty")).toBeTruthy(); cleanup(); data = () => undefined; await show(locale); expect(get("report-failed")).toBeTruthy(); cleanup()
    }
  })
})
